import { afterEach, describe, expect, test } from "bun:test";

import { audioTrackOrder, directAudioSelection, parseAudioSelect, resolveAudioPreference } from "./audio";
import { getPlaybackInfo } from "./client";

const engTrueHd = { id: 2, streamType: 2, index: 1, codec: "truehd", channels: 8, languageCode: "eng", selected: true, displayTitle: "English (TrueHD 7.1)" };
const engAc3 = { id: 3, streamType: 2, index: 2, codec: "ac3", channels: 6, languageCode: "eng", displayTitle: "English (AC3 5.1)" };
const engCommentary = { id: 4, streamType: 2, index: 3, codec: "aac", channels: 2, languageCode: "eng", title: "Director's Commentary", displayTitle: "Commentary (AAC Stereo)" };
const jpnAac = { id: 5, streamType: 2, index: 4, codec: "aac", channels: 2, languageCode: "jpn", displayTitle: "Japanese (AAC Stereo)" };
const decodable = (s: { codec?: string }) => s.codec === "aac" || s.codec === "ac3";

describe("parseAudioSelect", () => {
  test("reads known tokens and ignores the rest", () => {
    expect(parseAudioSelect("aid")).toEqual(["aid"]);
    expect(parseAudioSelect(" index ,future")).toEqual(["index"]);
    expect(parseAudioSelect(undefined)).toEqual([]);
  });
});

describe("resolveAudioPreference", () => {
  const all = [engTrueHd, engAc3, engCommentary, jpnAac];
  const pick = (langs: string[], preferDecodable = true) =>
    resolveAudioPreference(all, langs, { decodable, preferDecodable, fallback: engTrueHd })?.id;

  test("the first preferred language the item has wins, in any spelling", () => {
    expect(pick(["ja", "en"])).toBe(5);
    expect(pick(["fre", "jpn"])).toBe(5);
    expect(pick(["de"])).toBeUndefined();
  });

  test("within a language, a decodable track beats one that would force a transcode", () => {
    expect(pick(["en"])).toBe(3);
  });

  test("when the item transcodes anyway, the file's default track is kept", () => {
    expect(pick(["en"], false)).toBe(2);
  });

  test("a commentary is never chosen by language", () => {
    expect(resolveAudioPreference([engCommentary, jpnAac], ["en", "ja"], { decodable, preferDecodable: true })?.id).toBe(5);
    expect(resolveAudioPreference([engCommentary], ["en"], { decodable, preferDecodable: true })).toBeUndefined();
  });

  test("the same region wins over another region of the language, then more channels", () => {
    const ptPt = { id: 6, index: 1, codec: "aac", channels: 6, languageTag: "pt-PT", languageCode: "por" };
    const ptBr = { id: 7, index: 2, codec: "aac", channels: 2, languageTag: "pt-BR", languageCode: "por" };
    expect(resolveAudioPreference([ptPt, ptBr], ["pt-BR"], { decodable, preferDecodable: true })?.id).toBe(7);
    expect(resolveAudioPreference([ptBr, ptPt], ["pt"], { decodable, preferDecodable: true })?.id).toBe(6);
  });
});

describe("directAudioSelection", () => {
  const all = [engTrueHd, engAc3, engCommentary, jpnAac];

  test("mpv gets the 1-based demuxer position, a browser the index among decodable tracks", () => {
    expect(directAudioSelection(jpnAac, all, decodable, ["aid"])).toEqual({ audioIndex: 2, aid: 4, ffIndex: 4 });
    expect(directAudioSelection(jpnAac, all, decodable, ["index"])).toEqual({ audioIndex: 2 });
  });

  test("the demuxer order comes from the stream index, not Plex's list order", () => {
    const shuffled = [jpnAac, engAc3, engTrueHd];
    expect(audioTrackOrder(shuffled)?.map((s) => s.id)).toEqual([2, 3, 5]);
    expect(directAudioSelection(engAc3, shuffled, decodable, ["aid"])?.aid).toBe(2);
  });

  test("no selection for an undecodable track, a client that declared nothing, or an unmappable file", () => {
    expect(directAudioSelection(engTrueHd, all, decodable, ["aid", "index"])).toBeNull();
    expect(directAudioSelection(jpnAac, all, decodable, [])).toBeNull();
    const noIndex = { ...jpnAac, index: undefined };
    expect(directAudioSelection(noIndex, [engAc3, noIndex], decodable, ["aid"])).toBeNull();
    expect(directAudioSelection(noIndex, [engAc3, noIndex], decodable, ["aid", "index"])).toEqual({ audioIndex: 1 });
  });
});

describe("getPlaybackInfo chooses audio by pick and preferred language", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const mpvCaps = { videoCodecs: ["h264"], audioCodecs: ["aac", "ac3", "eac3"], directContainers: ["mkv"] };
  const video = { id: 1, streamType: 1, index: 0, codec: "h264" };
  const engSrt = { id: 10, streamType: 3, index: 5, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" };

  function fakePlex(audio: object[], audioCodec: string, subs: object[] = [], o: { putStatus?: number; metadataReads?: number } = {}) {
    const calls: string[] = [];
    let reads = 0;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
      if (url.pathname.startsWith("/library/metadata/")) {
        if (o.metadataReads != null && ++reads > o.metadataReads) return new Response("nope", { status: 500 });
        const part = { id: 88, key: "/library/parts/88/file.mkv", Stream: [video, ...audio, ...subs] };
        const media = { container: "mkv", videoCodec: "h264", audioCodec, Part: [part] };
        return new Response(JSON.stringify({ MediaContainer: { Metadata: [{ Media: [media] }] } }));
      }
      if (url.pathname.startsWith("/library/parts/")) return new Response("{}", { status: o.putStatus ?? 200 });
      return new Response(JSON.stringify({ MediaContainer: { Metadata: [{ Media: [{ audioDecision: "copy" }] }] } }));
    }) as typeof fetch;
    return calls;
  }
  const resolve = (opts: Parameters<typeof getPlaybackInfo>[5]) => getPlaybackInfo("http://plex", "tok", "cid", "2", 0, opts);
  const engAacDefault = { id: 2, streamType: 2, index: 1, codec: "aac", channels: 2, languageCode: "eng", selected: true };
  const puts = (calls: string[]) => calls.filter((c) => c.startsWith("PUT"));

  test("a preferred language that the client decodes stays on the direct play, with an mpv aid and no Plex PUT", async () => {
    const calls = fakePlex([engAacDefault, jpnAac], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("direct");
    expect(info?.audio).toMatchObject({ streamId: "5", source: "preference", delivery: "direct", aid: 2, ffIndex: 4, audioIndex: 1 });
    expect(info?.directAudio).toMatchObject({ streamId: "5", audioIndex: 1, aid: 2, ffIndex: 4 });
    expect(puts(calls)).toEqual([]);
  });

  test("a browser gets the decodable-subset index in directAudio", async () => {
    fakePlex([engTrueHd, engAc3, jpnAac], "truehd");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["index"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("direct");
    expect(info?.directAudio).toEqual({ streamId: "5", audioIndex: 1, lang: "jpn", label: "Japanese (AAC Stereo)", codec: "aac", langBase: "ja" });
  });

  test("within the language a decodable track is chosen over an undecodable default", async () => {
    fakePlex([engTrueHd, engAc3, jpnAac], "truehd");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["en"] });
    expect(info?.mode).toBe("direct");
    expect(info?.audio).toMatchObject({ streamId: "3", delivery: "direct", aid: 2 });
  });

  test("a preferred track the client can't decode is set for a transcode through the transient PUT", async () => {
    const jpnDts = { id: 6, streamType: 2, index: 2, codec: "dts", channels: 6, languageCode: "jpn" };
    const calls = fakePlex([engAacDefault, jpnDts], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("hls");
    expect(info?.audio).toMatchObject({ streamId: "6", source: "preference", delivery: "transcode" });
    expect(puts(calls).some((c) => c.includes("audioStreamID=6"))).toBe(true);
  });

  test("a transcode doesn't report a preferred track whose selection Plex rejected", async () => {
    const jpnDts = { id: 6, streamType: 2, index: 2, codec: "dts", channels: 6, languageCode: "jpn" };
    const calls = fakePlex([engAacDefault, jpnDts], "aac", [], { putStatus: 500 });
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("hls");
    expect(puts(calls).some((c) => c.includes("audioStreamID=6"))).toBe(true);
    expect(info?.audio).toBeUndefined();
  });

  test("a preference never changes a part whose prior selection can't be read back", async () => {
    const jpnDts = { id: 6, streamType: 2, index: 2, codec: "dts", channels: 6, languageCode: "jpn" };
    const calls = fakePlex([engAacDefault, jpnDts], "aac", [], { metadataReads: 1 });
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("hls");
    expect(puts(calls)).toEqual([]);
    expect(info?.audio).toBeUndefined();
  });

  test("a preference never changes a part with no audio selection to restore", async () => {
    const engNoSel = { id: 2, streamType: 2, index: 1, codec: "aac", channels: 2, languageCode: "eng", default: true };
    const jpnDts = { id: 6, streamType: 2, index: 2, codec: "dts", channels: 6, languageCode: "jpn" };
    const calls = fakePlex([engNoSel, jpnDts], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"] });
    expect(info?.mode).toBe("hls");
    expect(puts(calls)).toEqual([]);
    expect(info?.audio).toBeUndefined();
  });

  test("ties among preferred tracks follow the file's default flag, not Plex's live selection", async () => {
    const engA = { id: 7, streamType: 2, index: 1, codec: "aac", channels: 2, languageCode: "eng", default: true };
    const engB = { id: 8, streamType: 2, index: 2, codec: "aac", channels: 2, languageCode: "eng", selected: true };
    fakePlex([engA, engB], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["en"] });
    expect(info?.audio).toMatchObject({ streamId: "7", aid: 1 });
  });

  test("an explicit pick wins over the preference, and stays direct when the client can select it", async () => {
    const calls = fakePlex([engAacDefault, jpnAac], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"], audioStreamId: "2" });
    expect(info?.mode).toBe("direct");
    expect(info?.audio).toMatchObject({ streamId: "2", source: "pick", aid: 1 });
    expect(puts(calls)).toEqual([]);
  });

  test("a client that declares no audio selection is unchanged: a pick transcodes, the preference chooses nothing", async () => {
    fakePlex([engAacDefault, jpnAac], "aac");
    const picked = await resolve({ caps: mpvCaps, audioLangs: ["ja"], audioStreamId: "5" });
    expect(picked?.mode).toBe("hls");
    const preferred = await resolve({ caps: mpvCaps, audioLangs: ["ja"] });
    expect(preferred?.mode).toBe("direct");
    expect(preferred?.audio).toBeUndefined();
    expect(preferred?.directAudio).toBeUndefined();
  });

  test("no preferred language on the item leaves the file's own audio", async () => {
    fakePlex([engAacDefault, jpnAac], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["de"] });
    expect(info?.mode).toBe("direct");
    expect(info?.audio).toBeUndefined();
  });

  test("a quality cap transcodes with the preferred track selected", async () => {
    const calls = fakePlex([engAacDefault, jpnAac], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"], quality: "10mbps-1080p" });
    expect(info?.mode).toBe("hls");
    expect(puts(calls).some((c) => c.includes("audioStreamID=5"))).toBe(true);
  });

  test("the preferred language that is already the default needs no PUT on a transcode", async () => {
    const calls = fakePlex([engAacDefault, jpnAac], "aac");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["en"], forceHls: true });
    expect(info?.mode).toBe("hls");
    expect(info?.audio).toMatchObject({ streamId: "2", delivery: "transcode" });
    expect(puts(calls)).toEqual([]);
  });

  test("the companion rescue carries an mpv aid for a client that selects by aid", async () => {
    fakePlex([engTrueHd, engAc3], "truehd");
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"] });
    expect(info?.mode).toBe("direct");
    expect(info?.audio).toMatchObject({ streamId: "3", source: "companion", aid: 2, ffIndex: 2 });
  });

  test("auto subtitles judge the audio the preference chose", async () => {
    fakePlex([engAacDefault, jpnAac], "aac", [engSrt]);
    const subtitlePref = { mode: "auto" as const, langs: ["en"], sdh: false, audioLangs: ["ja"] };
    // Japanese audio is in a preferred audio language: understood, no subtitles.
    const ja = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"], subtitleCaps: ["embedded-text"], subtitlePref });
    expect(ja?.audio?.streamId).toBe("5");
    expect(ja?.subtitle).toBeUndefined();
    // Preferring German audio (not on the item) and judging only English subtitles as understood: the English default plays.
    const pref2 = { mode: "auto" as const, langs: ["fr"], sdh: false, audioLangs: ["de"] };
    const de = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["de"], subtitleCaps: ["embedded-text"], subtitlePref: pref2 });
    expect(de?.audio).toBeUndefined();
    expect(de?.subtitle).toBeUndefined();
  });

  test("auto subtitles turn on when the preferred audio is foreign to the subtitle languages", async () => {
    fakePlex([engAacDefault, jpnAac], "aac", [engSrt]);
    const subtitlePref = { mode: "auto" as const, langs: ["en"], sdh: false, audioLangs: [] };
    const info = await resolve({ caps: mpvCaps, audioSelect: ["aid"], audioLangs: ["ja"], subtitleCaps: ["embedded-text"], subtitlePref });
    expect(info?.audio?.streamId).toBe("5");
    expect(info?.subtitle).toMatchObject({ streamId: "10", delivery: "embedded" });
  });
});
