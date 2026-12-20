import { afterEach, beforeEach, expect, mock, test } from "bun:test";

let server = "http://a.test";
mock.module("./auth", () => ({ getServerUrl: () => server, getToken: () => null }));
mock.module("@react-native-async-storage/async-storage", () => ({
  default: { setItem: async () => {}, removeItem: async () => {}, multiGet: async () => [] },
}));

const { getNetwork, probeConnection } = await import("./plex-connection");
const { api } = await import("./api");
type Info = Awaited<ReturnType<typeof api.media>>;
const subUrl = (info: Info) => (info.subtitle && "url" in info.subtitle ? info.subtitle.url : undefined);

const realFetch = globalThis.fetch;
const answer = (body: unknown) => {
  globalThis.fetch = (async () => Response.json(body)) as unknown as typeof fetch;
};
const conns = { local: "http://local.test", remote: "http://remote.test", relay: "http://relay.test" };

beforeEach(() => {
  server = "http://a.test";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a remote answering with an error status falls through to the relay", async () => {
  globalThis.fetch = (async (input: string) => {
    if (input.endsWith("/api/v1/connections")) return Response.json(conns);
    if (input.startsWith(conns.local)) throw new Error("unreachable");
    if (input.startsWith(conns.remote)) return new Response("bad gateway", { status: 502 });
    return new Response("ok");
  }) as typeof fetch;
  expect(await probeConnection()).toBe("relay");
  expect(getNetwork()).toBe("relay");
});

test("a probe that outlives a server change doesn't publish its result", async () => {
  globalThis.fetch = (async (input: string) => {
    if (input.endsWith("/api/v1/connections")) return Response.json(conns);
    if (input.startsWith(conns.local)) {
      server = "http://b.test";
      return new Response("ok");
    }
    throw new Error("unreachable");
  }) as typeof fetch;
  const before = getNetwork();
  expect(await probeConnection()).toBe("local");
  expect(getNetwork()).toBe(before);
});

test("a server-relative sidecar subtitle URL is made absolute like the playlist", async () => {
  answer({ url: "/api/v1/hls/x.m3u8", mode: "transcode", subtitle: { delivery: "sidecar", url: "/api/v1/subs/1.vtt", sid: 1 } });
  const info = await api.media("ch", "rk", 0, {});
  expect(info.url).toBe("http://a.test/api/v1/hls/x.m3u8");
  expect(subUrl(info)).toBe("http://a.test/api/v1/subs/1.vtt");
});

test("absolute and non-sidecar subtitle URLs are left alone", async () => {
  answer({ url: "https://plex.test/x.m3u8", mode: "transcode", subtitle: { delivery: "sidecar", url: "https://plex.test/1.vtt", sid: 1 } });
  expect(subUrl(await api.media("ch", "rk", 0, {}))).toBe("https://plex.test/1.vtt");
  answer({ url: "/x.m3u8", mode: "direct", subtitle: { delivery: "embedded", sid: 2, ffIndex: 3 } });
  expect((await api.media("ch", "rk", 0, {})).subtitle).toEqual({ delivery: "embedded", sid: 2, ffIndex: 3 } as Info["subtitle"]);
});

test("relative URLs bind to the server that issued them, even if it changes mid-request", async () => {
  globalThis.fetch = (async () => {
    server = "http://b.test";
    return Response.json({ url: "/x.m3u8", mode: "hls", subtitle: { delivery: "sidecar", url: "/1.vtt", sid: 1 } });
  }) as unknown as typeof fetch;
  const info = await api.media("ch", "rk", 0, {});
  expect(info.url).toBe("http://a.test/x.m3u8");
  expect(subUrl(info)).toBe("http://a.test/1.vtt");
});
