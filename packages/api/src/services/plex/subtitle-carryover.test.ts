import { afterEach, describe, expect, test } from "bun:test";

import { getPlaybackInfo } from "./client";
import { type PlexSubtitleStream, resolveSubtitleSelection, type SubtitleCapability } from "./subtitles";

const MPV: SubtitleCapability[] = ["embedded-text", "embedded-image", "sidecar-srt", "sidecar-ass", "sidecar-vtt"];
const label = (s: PlexSubtitleStream & { displayTitle?: string }) => s.displayTitle ?? "";

describe("resolveSubtitleSelection", () => {
  const eng = { id: 10, streamType: 3, index: 2, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" };
  const fre = { id: 11, streamType: 3, index: 3, codec: "srt", languageCode: "fra", displayTitle: "French (SRT)" };
  const engPgs = { id: 12, streamType: 3, index: 4, codec: "pgs", languageCode: "eng", displayTitle: "English (PGS)" };
  const native = (s: PlexSubtitleStream) => s.codec === "srt";

  test("the exact stream id wins when it belongs to the item", () => {
    expect(resolveSubtitleSelection([eng, fre, engPgs], { streamId: "12", lang: "fre" }, { label, native })?.id).toBe(12);
  });

  test("another item's id carries by language", () => {
    expect(resolveSubtitleSelection([eng, fre], { streamId: "999", lang: "fr", label: "French (PGS)" }, { label, native })?.id).toBe(11);
    expect(resolveSubtitleSelection([engPgs, eng], { streamId: "999", lang: "eng" }, { label, native })?.id).toBe(10);
  });

  test("without a language (the setting off, or an old client) a foreign id selects nothing", () => {
    expect(resolveSubtitleSelection([eng, fre], { streamId: "999" }, { label, native })).toBeUndefined();
  });

  test("off and no selection select nothing, whatever the language", () => {
    expect(resolveSubtitleSelection([eng], { streamId: "off", lang: "eng" }, { label, native })).toBeUndefined();
    expect(resolveSubtitleSelection([eng], { lang: "eng" }, { label, native })).toBeUndefined();
  });

  test("the last tie goes to file order, not Plex's array order", () => {
    const late = { id: 40, streamType: 3, index: 4, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" };
    const early = { id: 41, streamType: 3, index: 2, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" };
    const sidecar = { id: 42, streamType: 3, codec: "srt", key: "/library/streams/42", languageCode: "eng", displayTitle: "English (SRT)" };
    expect(resolveSubtitleSelection([sidecar, late, early], { streamId: "1", lang: "eng" }, { label, native })?.id).toBe(41);
  });

  test("a forced previous choice carries to a forced track even when its label doesn't say so", () => {
    const full = { id: 50, streamType: 3, index: 2, codec: "srt", languageCode: "eng", displayTitle: "ENG (SRT)" };
    const forced = { id: 51, streamType: 3, index: 3, codec: "srt", languageCode: "eng", forced: 1, displayTitle: "ENG (SRT)" };
    const pick = (f?: boolean) =>
      resolveSubtitleSelection([full, forced], { streamId: "1", lang: "eng", label: "ENG (SRT)", forced: f }, { label, native })?.id;
    expect(pick(true)).toBe(51);
    expect(pick(false)).toBe(50);
    expect(pick(undefined)).toBe(50);
  });

  test("Plex's languageTag and language name count too", () => {
    const tagged = { id: 13, streamType: 3, index: 5, codec: "srt", languageTag: "pt-BR" };
    const named = { id: 14, streamType: 3, index: 6, codec: "srt", language: "German" };
    expect(resolveSubtitleSelection([tagged, named], { streamId: "1", lang: "por" }, { label, native })?.id).toBe(13);
    expect(resolveSubtitleSelection([tagged, named], { streamId: "1", lang: "ger" }, { label, native })?.id).toBe(14);
  });
});

describe("getPlaybackInfo carries the subtitle language to the next program", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const caps = { videoCodecs: ["h264"], audioCodecs: ["aac"], directContainers: ["mkv"] };
  const video = { id: 1, streamType: 1, index: 0, codec: "h264" };
  const audio = { id: 2, streamType: 2, index: 1, codec: "aac", languageCode: "eng" };

  function fakePlex(subs: object[]) {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
      if (url.pathname.startsWith("/library/metadata/")) {
        const part = { id: 88, key: "/library/parts/88/file.mkv", Stream: [video, audio, ...subs] };
        const media = { container: "mkv", videoCodec: "h264", audioCodec: "aac", Part: [part] };
        return new Response(JSON.stringify({ MediaContainer: { Metadata: [{ Media: [media] }] } }));
      }
      return new Response("{}");
    }) as typeof fetch;
    return calls;
  }

  const prev = { subtitleStreamId: "500", subtitleLang: "eng", subtitleLabel: "English (SRT)" };

  test("the same language is on, natively, and the response says which track", async () => {
    const calls = fakePlex([
      { id: 30, streamType: 3, index: 2, codec: "pgs", languageCode: "eng", displayTitle: "English (PGS)" },
      { id: 31, streamType: 3, index: 3, codec: "srt", languageCode: "spa", displayTitle: "Spanish (SRT)" },
      { id: 32, streamType: 3, index: 4, codec: "srt", languageTag: "en", languageCode: "eng", displayTitle: "English (SRT)" },
    ]);
    // This client draws text but not image subtitles, so the English SRT beats the English PGS that would burn.
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: ["embedded-text"], ...prev });
    expect(info?.mode).toBe("direct");
    // The response's lang keeps Plex's tag (the most specific value) for the client to echo.
    expect(info?.subtitle).toMatchObject({ streamId: "32", delivery: "embedded", sid: 3, lang: "en", forced: false });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("between tracks the client draws alike, the first in the file wins", async () => {
    fakePlex([
      { id: 33, streamType: 3, index: 2, codec: "pgs", languageCode: "eng", displayTitle: "English (PGS)" },
      { id: 34, streamType: 3, index: 3, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" },
    ]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, ...prev });
    expect(info?.subtitle).toMatchObject({ streamId: "33", delivery: "embedded", sid: 1 });
  });

  test("a burn client gets the language burned in", async () => {
    const calls = fakePlex([
      { id: 40, streamType: 3, index: 2, codec: "srt", languageCode: "ger", displayTitle: "German (SRT)" },
      { id: 41, streamType: 3, index: 3, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" },
    ]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, ...prev });
    expect(info?.mode).toBe("hls");
    expect(info?.subtitle).toMatchObject({ streamId: "41", delivery: "burn" });
    expect(calls.some((c) => c.startsWith("PUT /library/parts/88") && c.includes("subtitleStreamID=41"))).toBe(true);
  });

  test("a next program without the language plays with subtitles off, and direct", async () => {
    const calls = fakePlex([
      { id: 50, streamType: 3, index: 2, codec: "srt", languageCode: "fre", displayTitle: "French (SRT)" },
      { id: 51, streamType: 3, codec: "srt", key: "/library/streams/51", displayTitle: "Unknown (SRT External)" },
    ]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, ...prev });
    expect(info?.mode).toBe("direct");
    expect(info?.subtitle).toBeUndefined();
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("a forced-only next program carries onto its forced track", async () => {
    fakePlex([{ id: 60, streamType: 3, index: 2, codec: "srt", languageCode: "eng", forced: 1, displayTitle: "English (SRT Forced)" }]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, ...prev });
    expect(info?.subtitle).toMatchObject({ streamId: "60", delivery: "embedded" });
  });

  test("the response's lang is reusable even for a track Plex names only by language name", async () => {
    fakePlex([{ id: 80, streamType: 3, index: 2, codec: "srt", language: "German", displayTitle: "German (SRT)" }]);
    const first = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitleStreamId: "80" });
    expect(first?.subtitle?.lang).toBe("German");
    fakePlex([{ id: 81, streamType: 3, index: 2, codec: "srt", languageCode: "ger", displayTitle: "Deutsch (SRT)" }]);
    const next = await getPlaybackInfo("http://plex", "tok", "cid", "3", 0, {
      caps,
      subtitleCaps: MPV,
      subtitleStreamId: "80",
      subtitleLang: first!.subtitle!.lang,
      subtitleLabel: first!.subtitle!.label,
    });
    expect(next?.subtitle).toMatchObject({ streamId: "81", forced: false });
  });

  test("a forced selection is reported as forced", async () => {
    fakePlex([{ id: 90, streamType: 3, index: 2, codec: "srt", languageCode: "eng", forced: 1, displayTitle: "English (SRT)" }]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitleStreamId: "90" });
    expect(info?.subtitle).toMatchObject({ streamId: "90", forced: true });
  });

  test("without subtitleLang a foreign id is dropped, as before", async () => {
    fakePlex([{ id: 70, streamType: 3, index: 2, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" }]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitleStreamId: "500" });
    expect(info?.subtitle).toBeUndefined();
  });
});
