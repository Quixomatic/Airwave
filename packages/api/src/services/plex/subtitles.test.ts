import { afterEach, describe, expect, test } from "bun:test";

import { getPlaybackInfo } from "./client";
import {
  embeddedSubtitleOrder,
  localSubtitleDelivery,
  parseSubtitleCapabilities,
  type PlexSubtitleStream,
  type SubtitleCapability,
} from "./subtitles";

const MPV: SubtitleCapability[] = ["embedded-text", "embedded-image", "sidecar-srt", "sidecar-ass", "sidecar-vtt"];
const partUrl = (path: string, query: string) => `http://plex${path}?${query ? `${query}&` : ""}X-Plex-Token=tok`;

// Shaped like a real Plex part: video at index 0, audio at 1, an in-video caption that shares the video's index,
// embedded subtitles out of order in the Stream array, and a keyed sidecar with no index.
const video = { id: 1, streamType: 1, index: 0, codec: "h264" };
const audio = { id: 2, streamType: 2, index: 1, codec: "aac" };
const cc: PlexSubtitleStream = { id: 3, streamType: 3, index: 0, codec: "eia_608", embeddedInVideo: "1" };
const pgs: PlexSubtitleStream = { id: 12, streamType: 3, index: 4, codec: "pgs", languageCode: "eng" };
const srt: PlexSubtitleStream = { id: 10, streamType: 3, index: 2, codec: "srt", languageCode: "eng" };
const ass: PlexSubtitleStream = { id: 11, streamType: 3, index: 3, codec: "ass", languageCode: "jpn" };
const sidecar: PlexSubtitleStream = { id: 20, streamType: 3, codec: "srt", key: "/library/streams/20" };
const streams = [video, audio, cc, pgs, srt, ass, sidecar];

describe("parseSubtitleCapabilities", () => {
  test("keeps known tokens once and ignores unknown ones", () => {
    expect(parseSubtitleCapabilities("embedded-text, sidecar-srt,future-thing,embedded-text")).toEqual([
      "embedded-text",
      "sidecar-srt",
    ]);
  });
  test("absent or empty means none", () => {
    expect(parseSubtitleCapabilities(undefined)).toEqual([]);
    expect(parseSubtitleCapabilities("")).toEqual([]);
  });
});

describe("embeddedSubtitleOrder", () => {
  test("lists the file's own subtitle tracks in demuxer order, without sidecars or in-video captions", () => {
    expect(embeddedSubtitleOrder(streams)?.map((s) => s.id)).toEqual([10, 11, 12]);
  });
  test("refuses to map a file with an unplaceable track", () => {
    expect(embeddedSubtitleOrder([srt, { id: 13, streamType: 3, codec: "srt" }])).toBeNull();
  });
});

describe("localSubtitleDelivery", () => {
  test("embedded text and image tracks map to their 1-based position", () => {
    expect(localSubtitleDelivery(srt, streams, MPV, partUrl)).toEqual({
      delivery: "embedded",
      streamId: "10",
      codec: "srt",
      sid: 1,
      ffIndex: 2,
    });
    expect(localSubtitleDelivery(pgs, streams, MPV, partUrl)).toMatchObject({ delivery: "embedded", sid: 3, ffIndex: 4 });
  });

  test("a sidecar is loaded in its own format and lands after the embedded tracks", () => {
    expect(localSubtitleDelivery(sidecar, streams, MPV, partUrl)).toEqual({
      delivery: "sidecar",
      streamId: "20",
      codec: "srt",
      format: "srt",
      url: "http://plex/library/streams/20.srt?encoding=utf-8&X-Plex-Token=tok",
      sid: 4,
    });
  });

  test("anything the client did not declare falls back to burn-in (null)", () => {
    expect(localSubtitleDelivery(srt, streams, [], partUrl)).toBeNull();
    expect(localSubtitleDelivery(pgs, streams, ["embedded-text"], partUrl)).toBeNull();
    expect(localSubtitleDelivery(srt, streams, ["embedded-image"], partUrl)).toBeNull();
    expect(localSubtitleDelivery(sidecar, streams, ["embedded-text", "sidecar-vtt"], partUrl)).toBeNull();
  });

  test("a sidecar-vtt client gets WebVTT from the server for an SRT or WebVTT sidecar", () => {
    const vttUrl = (path: string, format: string) => `/api/v1/subtitles/h.vtt#${path}|${format}`;
    expect(localSubtitleDelivery(sidecar, streams, ["sidecar-vtt"], partUrl, vttUrl)).toEqual({
      delivery: "sidecar",
      streamId: "20",
      codec: "srt",
      format: "vtt",
      url: "/api/v1/subtitles/h.vtt#/library/streams/20.srt|srt",
      sid: 4,
    });
    const vtt: PlexSubtitleStream = { id: 22, streamType: 3, codec: "vtt", key: "/library/streams/22" };
    expect(localSubtitleDelivery(vtt, [...streams, vtt], MPV, partUrl, vttUrl)).toMatchObject({
      format: "vtt",
      url: "/api/v1/subtitles/h.vtt#/library/streams/22.vtt|vtt",
    });
    // A client that loads the native SRT keeps Plex's own URL; ASS has no WebVTT conversion.
    expect(localSubtitleDelivery(sidecar, streams, MPV, partUrl, vttUrl)).toMatchObject({ format: "srt" });
    const assSidecar: PlexSubtitleStream = { id: 23, streamType: 3, codec: "ass", key: "/library/streams/23" };
    expect(localSubtitleDelivery(assSidecar, [...streams, assSidecar], ["sidecar-vtt"], partUrl, vttUrl)).toBeNull();
    // Embedded tracks can't be read out of a direct-played file by a browser.
    expect(localSubtitleDelivery(srt, streams, ["sidecar-vtt"], partUrl, vttUrl)).toBeNull();
  });

  test("in-video captions and unknown codecs are burned in", () => {
    expect(localSubtitleDelivery(cc, streams, MPV, partUrl)).toBeNull();
    const odd: PlexSubtitleStream = { id: 14, streamType: 3, index: 5, codec: "teletext" };
    expect(localSubtitleDelivery(odd, [...streams, odd], MPV, partUrl)).toBeNull();
  });

  test("roku-mkv covers only an SRT track of a direct-played MKV", () => {
    const ROKU: SubtitleCapability[] = ["roku-mkv", "sidecar-srt"];
    expect(localSubtitleDelivery(srt, streams, ROKU, partUrl, undefined, "mkv")).toEqual({
      delivery: "embedded",
      streamId: "10",
      codec: "srt",
      sid: 1,
      ffIndex: 2,
    });
    expect(localSubtitleDelivery(srt, streams, ROKU, partUrl, undefined, "MKV")).toMatchObject({ delivery: "embedded" });
    // Roku draws no ASS or bitmap tracks, and reads no text tracks out of an MP4.
    expect(localSubtitleDelivery(ass, streams, ROKU, partUrl, undefined, "mkv")).toBeNull();
    expect(localSubtitleDelivery(pgs, streams, ROKU, partUrl, undefined, "mkv")).toBeNull();
    expect(localSubtitleDelivery(srt, streams, ROKU, partUrl, undefined, "mp4")).toBeNull();
    expect(localSubtitleDelivery(srt, streams, ROKU, partUrl)).toBeNull();
    // Its SRT sidecars are sideloaded as Plex's own file.
    expect(localSubtitleDelivery(sidecar, streams, ROKU, partUrl, undefined, "mp4")).toMatchObject({
      delivery: "sidecar",
      format: "srt",
      url: "http://plex/library/streams/20.srt?encoding=utf-8&X-Plex-Token=tok",
    });
  });

  test("roku-mkv is a known capability", () => {
    expect(parseSubtitleCapabilities("roku-mkv,sidecar-srt")).toEqual(["roku-mkv", "sidecar-srt"]);
  });

  test("an idx/sub sidecar pair has no loadable text format", () => {
    const idx: PlexSubtitleStream = { id: 21, streamType: 3, codec: "vobsub", key: "/library/streams/21" };
    expect(localSubtitleDelivery(idx, [...streams, idx], MPV, partUrl)).toBeNull();
  });
});

describe("getPlaybackInfo subtitle delivery", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const caps = { videoCodecs: ["h264"], audioCodecs: ["aac"], directContainers: ["mkv"] };

  function fakePlex() {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname.startsWith("/library/metadata/")) {
        const metadata = {
          MediaContainer: {
            Metadata: [
              {
                Media: [
                  {
                    container: "mkv",
                    videoCodec: "h264",
                    audioCodec: "aac",
                    Part: [{ id: 77, key: "/library/parts/77/file.mkv", Stream: streams }],
                  },
                ],
              },
            ],
          },
        };
        return new Response(JSON.stringify(metadata));
      }
      return new Response("{}");
    }) as typeof fetch;
    return calls;
  }

  test("a subtitle the client renders keeps the direct play and never touches Plex's selection", async () => {
    const calls = fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 600, {
      caps,
      subtitleStreamId: "11",
      subtitleCaps: MPV,
    });
    expect(info?.mode).toBe("direct");
    expect(info?.subtitle).toMatchObject({ delivery: "embedded", streamId: "11", sid: 2, lang: "jpn" });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("a sidecar URL is built on the client's base", async () => {
    fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      subtitleStreamId: "20",
      subtitleCaps: MPV,
      clientBaseUrl: "https://remote.example:32400",
    });
    expect(info?.subtitle).toMatchObject({
      delivery: "sidecar",
      url: "https://remote.example:32400/library/streams/20.srt?encoding=utf-8&X-Plex-Token=tok",
    });
  });

  test("a sidecar-vtt sidecar rides along with a direct play, from the server", async () => {
    const calls = fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      subtitleStreamId: "20",
      subtitleCaps: ["sidecar-vtt"],
      subtitleVttUrl: (path) => `/api/v1/subtitles/x.vtt?src=${path}`,
    });
    expect(info?.mode).toBe("direct");
    expect(info?.subtitle).toMatchObject({ delivery: "sidecar", format: "vtt", url: "/api/v1/subtitles/x.vtt?src=/library/streams/20.srt" });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("Roku keeps the direct play for an MKV's SRT track and burns its ASS track", async () => {
    const calls = fakePlex();
    const native = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      subtitleStreamId: "10",
      subtitleCaps: ["roku-mkv", "sidecar-srt"],
    });
    expect(native?.mode).toBe("direct");
    expect(native?.subtitle).toMatchObject({ delivery: "embedded", streamId: "10", sid: 1, ffIndex: 2, lang: "eng" });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
    const burned = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      subtitleStreamId: "11",
      subtitleCaps: ["roku-mkv", "sidecar-srt"],
    });
    expect(burned?.mode).toBe("hls");
    expect(burned?.subtitle?.delivery).toBe("burn");
  });

  test("a sidecar-vtt client still burns an embedded subtitle", async () => {
    fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      subtitleStreamId: "10",
      subtitleCaps: ["sidecar-vtt"],
      subtitleVttUrl: () => "/unused",
    });
    expect(info?.mode).toBe("hls");
    expect(info?.subtitle?.delivery).toBe("burn");
  });

  test("without declared capabilities the subtitle is burned in, as before", async () => {
    const calls = fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { caps, subtitleStreamId: "10" });
    expect(info?.mode).toBe("hls");
    expect(info?.url).toContain("subtitles=burn");
    expect(info?.subtitle).toMatchObject({ delivery: "burn", streamId: "10" });
    expect(calls).toContain("PUT /library/parts/77");
  });

  test("a playback that transcodes anyway still burns the subtitle", async () => {
    fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, {
      caps,
      quality: "10mbps-1080p",
      subtitleStreamId: "10",
      subtitleCaps: MPV,
    });
    expect(info?.mode).toBe("hls");
    expect(info?.subtitle?.delivery).toBe("burn");
  });

  test("tracks carry the metadata clients and follow-ons need", async () => {
    fakePlex();
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "1", 0, { caps });
    expect(info?.subtitle).toBeUndefined();
    expect(info?.subtitleTracks.find((t) => t.id === "12")).toMatchObject({ codec: "pgs", image: true, external: false });
    expect(info?.subtitleTracks.find((t) => t.id === "20")).toMatchObject({ external: true, image: false });
  });
});
