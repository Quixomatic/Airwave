import { afterEach, describe, expect, test } from "bun:test";

import { getPlaybackInfo } from "./client";
import { selectionLimits } from "./stream-selection";

const realFetch = globalThis.fetch;
const defaultLimits = { ...selectionLimits };
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(selectionLimits, defaultLimits);
});

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

type FakeOpts = {
  /** The part's selection when the test starts ("0" = no subtitle). */
  audio?: string;
  sub?: string;
  /** How long /decision takes (lets concurrent resolves overlap). */
  decisionMs?: number;
  restoreFails?: boolean;
  metadataFails?: (n: number) => boolean;
  onPut?: () => void;
  /** Runs while /decision is in flight (e.g. someone changes the selection in a Plex app). */
  duringDecision?: (state: { audio: string; sub: string }) => void;
};

/** Fake Plex with real per-part selection state: PUTs change it, metadata reports it, /decision
 *  records the subtitle and audio selected at the moment it runs. */
function fakePlex(o: FakeOpts = {}) {
  const state = { audio: o.audio ?? "5", sub: o.sub ?? "0" };
  const calls: string[] = [];
  const decided: Array<{ session: string; audio: string; sub: string }> = [];
  const decisionSignals: Array<AbortSignal | null | undefined> = [];
  let metadataReads = 0;
  let puts = 0;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    const method = init?.method ?? "GET";
    const q = url.searchParams;
    calls.push(`${method} ${url.pathname}${method === "PUT" ? `?${q.toString()}` : ""}`);
    if (url.pathname.startsWith("/library/metadata/")) {
      metadataReads++;
      if (o.metadataFails?.(metadataReads)) return new Response("nope", { status: 500 });
      const stream = (id: string, streamType: number, codec: string) => ({
        id: Number(id),
        streamType,
        codec,
        selected: (streamType === 2 && state.audio === id) || (streamType === 3 && state.sub === id),
      });
      const body = {
        MediaContainer: {
          Metadata: [
            {
              Media: [
                {
                  container: "mkv",
                  videoCodec: "hevc",
                  audioCodec: "dca",
                  Part: [
                    {
                      id: 77,
                      key: "/library/parts/77/file.mkv",
                      Stream: [stream("5", 2, "dca"), stream("6", 2, "ac3"), stream("10", 3, "srt"), stream("11", 3, "pgs")],
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      return new Response(JSON.stringify(body));
    }
    if (method === "PUT") {
      puts++;
      o.onPut?.();
      if (o.restoreFails && puts > 1) throw new TypeError("network down");
      if (q.has("audioStreamID")) state.audio = q.get("audioStreamID")!;
      if (q.has("subtitleStreamID")) state.sub = q.get("subtitleStreamID")!;
      return new Response("");
    }
    if (url.pathname.endsWith("/decision")) {
      const snap = { session: q.get("session") ?? "", audio: state.audio, sub: state.sub };
      o.duringDecision?.(state);
      decisionSignals.push(init?.signal);
      const signal = init?.signal;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, o.decisionMs ?? 0);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      });
      decided.push(snap);
      return new Response(JSON.stringify({ MediaContainer: { Metadata: [{ Media: [{ videoDecision: "transcode" }] }] } }));
    }
    return new Response("{}");
  }) as typeof fetch;
  return { state, calls, decided, decisionSignals };
}

const resolve = (opts: Parameters<typeof getPlaybackInfo>[5]) =>
  getPlaybackInfo("http://plex", "tok", "cid", "1", 0, opts);

describe("transient stream selection", () => {
  test("burn: PUT the subtitle, decide, then restore the prior selection", async () => {
    const plex = fakePlex({ sub: "0" });
    const info = await resolve({ subtitleStreamId: "10" });
    expect(info?.mode).toBe("hls");
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
    expect(plex.calls.filter((c) => !c.startsWith("GET /library/metadata"))).toEqual([
      "PUT /library/parts/77?allParts=0&subtitleStreamID=10",
      "GET /video/:/transcode/universal/decision",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
    ]);
    expect(plex.state).toEqual({ audio: "5", sub: "0" });
  });

  test("the prior selection is someone else's choice: it comes back, not \"off\"", async () => {
    const plex = fakePlex({ sub: "11", audio: "6" });
    await resolve({ subtitleStreamId: "10", audioStreamId: "5" });
    expect(plex.decided).toEqual([expect.objectContaining({ sub: "10", audio: "5" })]);
    expect(plex.state).toEqual({ audio: "6", sub: "11" });
  });

  test("audio is transient too", async () => {
    const plex = fakePlex({ audio: "5" });
    await resolve({ audioStreamId: "6" });
    expect(plex.decided.map((d) => d.audio)).toEqual(["6"]);
    expect(plex.calls.filter((c) => c.startsWith("PUT"))).toEqual([
      "PUT /library/parts/77?allParts=0&audioStreamID=6",
      "PUT /library/parts/77?allParts=0&audioStreamID=5",
    ]);
    expect(plex.state.audio).toBe("5");
  });

  test("a selection that's already in place needs no PUT", async () => {
    const plex = fakePlex({ sub: "10" });
    await resolve({ subtitleStreamId: "10" });
    expect(plex.calls.some((c) => c.startsWith("PUT"))).toBe(false);
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
  });

  test("\"off\" never touches the part's selection", async () => {
    const plex = fakePlex({ sub: "11" });
    const info = await resolve({ subtitleStreamId: "off", forceHls: true });
    expect(info?.mode).toBe("hls");
    expect(plex.calls.some((c) => c.startsWith("PUT"))).toBe(false);
    expect(plex.state.sub).toBe("11");
  });

  test("concurrent resolves of one part each decide on their own subtitle", async () => {
    const plex = fakePlex({ sub: "0", decisionMs: 20 });
    const [a, b] = await Promise.all([resolve({ subtitleStreamId: "10" }), resolve({ subtitleStreamId: "11" })]);
    const subFor = (session: string | null | undefined) => plex.decided.find((d) => d.session === session)?.sub;
    expect(subFor(a?.session)).toBe("10");
    expect(subFor(b?.session)).toBe("11");
    expect(plex.state.sub).toBe("0");
    const seq = plex.calls.filter((c) => c.startsWith("PUT") || c.includes("decision"));
    expect(seq).toEqual([
      "PUT /library/parts/77?allParts=0&subtitleStreamID=10",
      "GET /video/:/transcode/universal/decision",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=11",
      "GET /video/:/transcode/universal/decision",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
    ]);
  });

  test("a selection changed elsewhere during the decision is kept, not overwritten", async () => {
    const plex = fakePlex({
      sub: "0",
      audio: "5",
      duringDecision: (s) => {
        s.sub = "11";
      },
    });
    await resolve({ subtitleStreamId: "10", audioStreamId: "6" });
    expect(plex.decided).toEqual([expect.objectContaining({ sub: "10", audio: "6" })]);
    expect(plex.state).toEqual({ audio: "5", sub: "11" });
    expect(plex.calls.filter((c) => c.startsWith("PUT")).at(-1)).toBe("PUT /library/parts/77?allParts=0&audioStreamID=5");
  });

  test("a selection that can't be re-read after the decision is left alone, not overwritten blind", async () => {
    const plex = fakePlex({ sub: "0", metadataFails: (n) => n >= 3 });
    const info = await resolve({ subtitleStreamId: "10" });
    expect(info?.mode).toBe("hls");
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
    expect(plex.calls.filter((c) => c.startsWith("PUT"))).toEqual(["PUT /library/parts/77?allParts=0&subtitleStreamID=10"]);
    expect(plex.calls.filter((c) => c.startsWith("GET /library/metadata"))).toHaveLength(4);
  });

  test("a stalled decision can't keep the part held: it's cut off, restored and released", async () => {
    selectionLimits.decisionMs = 20;
    const plex = fakePlex({ sub: "0", decisionMs: 5_000 });
    const started = Date.now();
    const info = await resolve({ subtitleStreamId: "10" });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(info?.mode).toBe("hls");
    expect(plex.state.sub).toBe("0");
    expect(plex.calls.filter((c) => c.startsWith("PUT"))).toEqual([
      "PUT /library/parts/77?allParts=0&subtitleStreamID=10",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
    ]);
  });

  test("a resolve without a selection keeps today's unbounded decision", async () => {
    const plex = fakePlex();
    await resolve({ forceHls: true });
    expect(plex.decisionSignals).toEqual([undefined]);
  });

  test("a waiter gives up when the part stays busy, without overlapping the holder", async () => {
    selectionLimits.lockWaitMs = 10;
    const plex = fakePlex({ sub: "0", decisionMs: 80 });
    const first = resolve({ subtitleStreamId: "10" });
    await tick(1);
    await expect(resolve({ subtitleStreamId: "11" })).rejects.toThrow(/still busy/);
    await first;
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
    expect(plex.calls.some((c) => c.includes("subtitleStreamID=11"))).toBe(false);
    expect(plex.state.sub).toBe("0");
  });

  test("a failed restore never fails playback, and the part is released", async () => {
    const plex = fakePlex({ restoreFails: true });
    const info = await resolve({ subtitleStreamId: "10" });
    expect(info?.mode).toBe("hls");
    plex.calls.length = 0;
    await resolve({ subtitleStreamId: "11" });
    expect(plex.calls.some((c) => c.includes("decision"))).toBe(true);
  });

  test("an unreadable prior selection still burns, and nothing is guessed back", async () => {
    const plex = fakePlex({ metadataFails: (n) => n === 2 });
    await resolve({ subtitleStreamId: "10" });
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
    expect(plex.calls.filter((c) => c.startsWith("PUT"))).toEqual(["PUT /library/parts/77?allParts=0&subtitleStreamID=10"]);
  });

  test("a client that gives up after the PUT still gets the selection restored", async () => {
    const ctrl = new AbortController();
    const plex = fakePlex({ sub: "11", onPut: () => ctrl.abort() });
    await expect(resolve({ subtitleStreamId: "10", signal: ctrl.signal })).rejects.toThrow();
    expect(plex.calls.some((c) => c.includes("decision"))).toBe(false);
    expect(plex.state.sub).toBe("11");
    plex.calls.length = 0;
    await resolve({ subtitleStreamId: "10" });
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
  });

  test("a newcomer still waits for the holder after the last waiter gives up", async () => {
    const ctrl = new AbortController();
    const plex = fakePlex({ decisionMs: 30 });
    const first = resolve({ subtitleStreamId: "10" });
    await tick(1);
    const abandoned = resolve({ subtitleStreamId: "11", signal: ctrl.signal });
    await tick(1);
    ctrl.abort();
    await expect(abandoned).rejects.toThrow();
    const third = resolve({ subtitleStreamId: "11" });
    await Promise.all([first, third]);
    expect(plex.decided.map((d) => d.sub)).toEqual(["10", "11"]);
    expect(plex.calls.filter((c) => c.startsWith("PUT") || c.includes("decision"))).toEqual([
      "PUT /library/parts/77?allParts=0&subtitleStreamID=10",
      "GET /video/:/transcode/universal/decision",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=11",
      "GET /video/:/transcode/universal/decision",
      "PUT /library/parts/77?allParts=0&subtitleStreamID=0",
    ]);
    expect(plex.state.sub).toBe("0");
  });

  test("a resolve abandoned while waiting for the part never PUTs and releases it", async () => {
    const ctrl = new AbortController();
    const plex = fakePlex({ decisionMs: 20 });
    const first = resolve({ subtitleStreamId: "10" });
    await tick(1);
    const second = resolve({ subtitleStreamId: "11", signal: ctrl.signal });
    await tick(1);
    ctrl.abort();
    let firstDone = false;
    void first.then(() => {
      firstDone = true;
    });
    await expect(second).rejects.toThrow();
    expect(firstDone).toBe(false);
    await first;
    expect(plex.decided.map((d) => d.sub)).toEqual(["10"]);
    expect(plex.calls.filter((c) => c.includes("subtitleStreamID=11"))).toEqual([]);
    await resolve({ subtitleStreamId: "11" });
    expect(plex.decided.map((d) => d.sub)).toEqual(["10", "11"]);
    expect(plex.state.sub).toBe("0");
  });
});
