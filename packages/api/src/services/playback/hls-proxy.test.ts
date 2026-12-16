import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { acceptsGzip, forgetHlsSession, hlsIndex, hlsMaster, hlsStartPath, registerHlsHandle, resetHlsHandles, type HlsServe } from "./hls-proxy";

const LOCAL = "http://192.168.1.10:32400";
const REMOTE = "https://203-0-113-7.abc.plex.direct:32400";
const TOKEN = "tok/en+1";
const TOK = `X-Plex-Token=${encodeURIComponent(TOKEN)}`;
const SESSION = "channelguide-13966-606e5a03";
const START = `/video/:/transcode/universal/start.m3u8?session=${SESSION}&X-Plex-Token=${encodeURIComponent(TOKEN)}`;
const INDEX_PATH = `/video/:/transcode/universal/session/${SESSION}/base/index.m3u8`;

const MASTER = [
  "#EXTM3U",
  "#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=8647000,RESOLUTION=1920x818,FRAME-RATE=23.976000",
  `session/${SESSION}/base/index.m3u8`,
  "",
].join("\n");

function index(offset: number, segments = 10) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", '#EXT-X-MAP:URI="header"', "#EXT-X-TARGETDURATION:1", `#EXT-X-START:TIME-OFFSET=${offset.toFixed(6)}`, "#EXT-X-ALLOW-CACHE:NO", "#EXT-X-MEDIA-SEQUENCE:0"];
  for (let i = 0; i < segments; i++) lines.push("#EXTINF:1, nodesc", `${String(i).padStart(5, "0")}.ts`);
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

type Reply = { status?: number; body?: string; hang?: boolean; headers?: Record<string, string> };
const realFetch = globalThis.fetch;
let requests: string[] = [];
let inits: (RequestInit | undefined)[] = [];

/** Fake Plex: answers the server's LOCAL start.m3u8 / index.m3u8 fetches. Any other host is a test failure. */
function fakePlex(master: Reply, idx: Reply) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    inits.push(init);
    if (!url.startsWith(LOCAL)) throw new Error(`server fetched a non-local URL: ${url}`);
    const reply = url.includes("/start.m3u8") ? master : url.includes("/index.m3u8") ? idx : { status: 404 };
    if (reply.hang) {
      return new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason);
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    }
    return new Response(reply.body ?? null, { status: reply.status ?? 200, headers: reply.headers });
  }) as typeof fetch;
}

const register = (clientBase = REMOTE) =>
  registerHlsHandle({ session: SESSION, sourceId: "src-1", localMasterUrl: `${LOCAL}${START}`, clientMasterUrl: `${clientBase}${START}`, token: TOKEN });

const redirect = (r: HlsServe) => (r.kind === "redirect" ? r.url : `not a redirect (${r.kind})`);
const body = (r: HlsServe) => {
  if (r.kind !== "playlist") throw new Error(`expected a playlist, got ${JSON.stringify(r)}`);
  return r.body;
};

beforeEach(() => {
  resetHlsHandles();
  requests = [];
  inits = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("hls-proxy handles", () => {
  test("handles are unguessable and map to a server-relative start path", () => {
    const a = register();
    const b = register();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hlsStartPath(a)).toBe(`/api/v1/hls/${a}/start.m3u8`);
  });

  test("an unknown handle is unknown, not a redirect", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    expect((await hlsMaster("nope")).kind).toBe("unknown");
    expect((await hlsIndex("nope")).kind).toBe("unknown");
    expect(requests).toEqual([]);
  });

  test("stopping the session forgets its handles", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    const id = register();
    forgetHlsSession("src-1", "someone-else");
    forgetHlsSession("another-source", SESSION);
    expect((await hlsMaster(id)).kind).toBe("playlist");
    forgetHlsSession("src-1", SESSION);
    expect((await hlsMaster(id)).kind).toBe("unknown");
    expect((await hlsIndex(id)).kind).toBe("unknown");
  });

  test("a request in flight when the session is stopped gets nothing, not a fallback", async () => {
    fakePlex({ body: MASTER }, { hang: true });
    const id = register();
    await hlsMaster(id);
    const ctrl = new AbortController();
    const pending = hlsIndex(id, ctrl.signal);
    await Bun.sleep(5);
    forgetHlsSession("src-1", SESSION);
    ctrl.abort();
    expect((await pending).kind).toBe("unknown");
  });

  test("handles expire", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    const id = register();
    const realNow = Date.now;
    Date.now = () => realNow() + 7 * 60 * 60_000;
    try {
      expect((await hlsMaster(id)).kind).toBe("unknown");
    } finally {
      Date.now = realNow;
    }
  });
});

describe("hls-proxy playlists", () => {
  test("master points its single variant at our index, fetched over the LOCAL base", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    const id = register();
    const p = body(await hlsMaster(id));
    expect(p.split("\n")).toEqual([
      "#EXTM3U",
      "#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=8647000,RESOLUTION=1920x818,FRAME-RATE=23.976000",
      "index.m3u8",
      "",
    ]);
    expect(requests).toEqual([`${LOCAL}${START}`]);
  });

  test("index is trimmed to the offset with segments on the CLIENT's base + token", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    const id = register();
    await hlsMaster(id);
    const p = body(await hlsIndex(id));
    const base = `${REMOTE}${INDEX_PATH.slice(0, INDEX_PATH.lastIndexOf("/") + 1)}`;
    expect(p).not.toContain("EXT-X-START");
    expect(p).toContain("#EXT-X-MEDIA-SEQUENCE:5\n");
    expect(p).toContain(`#EXT-X-MAP:URI="${base}header?${TOK}"`);
    const uris = p.split("\n").filter((l) => l && !l.startsWith("#"));
    expect(uris).toEqual([5, 6, 7, 8, 9].map((i) => `${base}0000${i}.ts?${TOK}`));
    expect(p.endsWith("#EXT-X-ENDLIST\n")).toBe(true);
    // The index itself came from the LOCAL base; Plex's master was fetched once.
    expect(requests).toEqual([`${LOCAL}${START}`, `${LOCAL}${INDEX_PATH}?${TOK}`]);
  });

  test("the master is fetched once even if the player asks again", async () => {
    fakePlex({ body: MASTER }, { body: index(5) });
    const id = register();
    await Promise.all([hlsMaster(id), hlsMaster(id), hlsIndex(id)]);
    await hlsIndex(id);
    expect(requests.filter((u) => u.includes("/start.m3u8"))).toHaveLength(1);
  });

  test("an index request without a prior master still resolves the variant", async () => {
    fakePlex({ body: MASTER }, { body: index(3) });
    const id = register();
    expect(body(await hlsIndex(id))).toContain("#EXT-X-MEDIA-SEQUENCE:3");
  });
});

describe("hls-proxy fallbacks hand the client Plex's own URL on its base", () => {
  const clientMaster = `${REMOTE}${START}`;
  const clientIndex = `${REMOTE}${INDEX_PATH}?${TOK}`;

  test("master non-200 → Plex's start.m3u8 (both routes)", async () => {
    fakePlex({ status: 503, body: "<html>503</html>" }, { body: index(5) });
    const id = register();
    expect(redirect(await hlsMaster(id))).toBe(clientMaster);
    expect(redirect(await hlsIndex(id))).toBe(clientMaster);
  });

  test("a failed master is retried, not cached", async () => {
    fakePlex({ status: 500 }, { body: index(5) });
    const id = register();
    expect(redirect(await hlsMaster(id))).toBe(clientMaster);
    fakePlex({ body: MASTER }, { body: index(5) });
    expect((await hlsMaster(id)).kind).toBe("playlist");
  });

  test("master that isn't a single-variant playlist → Plex's start.m3u8", async () => {
    const two = `${MASTER}#EXT-X-STREAM-INF:BANDWIDTH=1\nother.m3u8\n`;
    fakePlex({ body: two }, { body: index(5) });
    expect(redirect(await hlsMaster(register()))).toBe(clientMaster);
  });

  test("the server never follows a Plex redirect → Plex's index", async () => {
    fakePlex({ body: MASTER }, { status: 302, headers: { Location: "https://evil.example/x.m3u8" } });
    expect(redirect(await hlsIndex(register()))).toBe(clientIndex);
    expect(inits.every((i) => i?.redirect === "manual")).toBe(true);
    expect(requests.every((u) => u.startsWith(LOCAL))).toBe(true);
  });

  test("index non-200 → Plex's index", async () => {
    fakePlex({ body: MASTER }, { status: 404 });
    expect(redirect(await hlsIndex(register()))).toBe(clientIndex);
  });

  test("index aborted by the player → Plex's index", async () => {
    fakePlex({ body: MASTER }, { hang: true });
    const id = register();
    await hlsMaster(id);
    const ctrl = new AbortController();
    const pending = hlsIndex(id, ctrl.signal);
    ctrl.abort();
    expect(redirect(await pending)).toBe(clientIndex);
  });

  test("an index the trim rejects → Plex's index (never an untrimmed proxy)", async () => {
    fakePlex({ body: MASTER }, { body: index(5).replace("#EXT-X-ENDLIST\n", "") });
    expect(redirect(await hlsIndex(register()))).toBe(clientIndex);
  });

  test("an offset inside the first segment (nothing to trim) → Plex's index", async () => {
    fakePlex({ body: MASTER }, { body: index(0.5) });
    expect(redirect(await hlsIndex(register()))).toBe(clientIndex);
  });

  test("the local client base redirects to the local Plex URL", async () => {
    fakePlex({ status: 503 }, { body: index(5) });
    expect(redirect(await hlsMaster(register(LOCAL)))).toBe(`${LOCAL}${START}`);
  });
});

describe("acceptsGzip", () => {
  test("honors quality values", () => {
    expect(acceptsGzip("gzip, deflate")).toBe(true);
    expect(acceptsGzip("deflate, gzip")).toBe(true);
    expect(acceptsGzip("gzip;q=0.5")).toBe(true);
    expect(acceptsGzip("*")).toBe(true);
    expect(acceptsGzip("gzip;q=0, identity;q=1")).toBe(false);
    expect(acceptsGzip("gzip; q=0")).toBe(false);
    expect(acceptsGzip("*;q=1, gzip;q=0")).toBe(false);
    expect(acceptsGzip("identity")).toBe(false);
    expect(acceptsGzip("")).toBe(false);
    expect(acceptsGzip(undefined)).toBe(false);
  });
});
