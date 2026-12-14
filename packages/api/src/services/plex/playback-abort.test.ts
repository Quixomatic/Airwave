import { afterEach, describe, expect, test } from "bun:test";

import { getPlaybackInfo } from "./client";

// An mkv the browser profile can't direct-play, with an audio track to select → the resolve issues the shared
// stream-selection PUT before the transcode decision.
const metadata = {
  MediaContainer: {
    Metadata: [
      {
        Media: [
          {
            container: "mkv",
            videoCodec: "hevc",
            audioCodec: "dca",
            Part: [{ id: 77, key: "/library/parts/77/file.mkv", Stream: [{ id: 5, streamType: 2, codec: "dca" }] }],
          },
        ],
      },
    ],
  },
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Fake Plex: records each request; `onMetadata` / `onPut` run as those requests arrive. */
function fakePlex(onMetadata?: () => void, onPut?: () => void) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    if (init?.method === "PUT") onPut?.();
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    if (url.includes("/library/metadata/")) {
      onMetadata?.();
      return new Response(JSON.stringify(metadata), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

describe("getPlaybackInfo abort", () => {
  test("a live request selects the stream (PUT) and asks for a decision", async () => {
    const calls = fakePlex();
    await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { audioStreamId: "5" });
    expect(calls).toContain("PUT /library/parts/77");
  });

  test("once the client gave up, the shared stream-selection PUT is never sent", async () => {
    const ctrl = new AbortController();
    const calls = fakePlex(() => ctrl.abort());
    await expect(
      getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { audioStreamId: "5", signal: ctrl.signal }),
    ).rejects.toThrow();
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("a client that gives up while the decision body is being read ends the resolve", async () => {
    const ctrl = new AbortController();
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/library/metadata/")) return new Response(JSON.stringify(metadata));
      if (url.includes("/transcode/universal/decision")) {
        // Headers arrive, then the client gives up mid-body: the body read rejects.
        const body = new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"MediaContainer":'));
            ctrl.abort();
            c.error(new DOMException("aborted", "AbortError"));
          },
        });
        return new Response(body);
      }
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return new Response("{}");
    }) as typeof fetch;
    await expect(
      getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { audioStreamId: "5", signal: ctrl.signal }),
    ).rejects.toThrow();
  });

  test("a client that gives up during the PUT never starts the transcode decision", async () => {
    const ctrl = new AbortController();
    const calls = fakePlex(undefined, () => ctrl.abort());
    await expect(
      getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { audioStreamId: "5", signal: ctrl.signal }),
    ).rejects.toThrow();
    expect(calls.some((c) => c.includes("/transcode/universal/decision"))).toBe(false);
  });
});
