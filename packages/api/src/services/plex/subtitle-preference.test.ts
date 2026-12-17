import { afterEach, describe, expect, test } from "bun:test";

import { getPlaybackInfo } from "./client";
import {
  parseLanguageList,
  parseSubtitlePreference,
  type PlexSubtitleStream,
  resolveSubtitlePreference,
  type SubtitleCapability,
  type SubtitlePreference,
} from "./subtitles";

const MPV: SubtitleCapability[] = ["embedded-text", "embedded-image", "sidecar-srt", "sidecar-ass", "sidecar-vtt"];
const label = (s: PlexSubtitleStream & { displayTitle?: string }) => s.displayTitle ?? "";
const native = () => true;
const opts = { label, native };
const pref = (p: Partial<SubtitlePreference>): SubtitlePreference => ({ mode: "on", langs: ["en"], sdh: false, audioLangs: [], ...p });

const eng = { id: 10, streamType: 3, index: 2, codec: "srt", languageCode: "eng", displayTitle: "English (SRT)" };
const engSdh = { id: 11, streamType: 3, index: 3, codec: "srt", languageCode: "eng", displayTitle: "SDH - English (SRT)" };
const engForced = { id: 12, streamType: 3, index: 4, codec: "srt", languageCode: "eng", forced: 1, displayTitle: "Forced (English SRT)" };
const fre = { id: 13, streamType: 3, index: 5, codec: "srt", languageCode: "fre", displayTitle: "French (SRT)" };
const spa = { id: 14, streamType: 3, index: 6, codec: "srt", languageTag: "es-419", languageCode: "spa", displayTitle: "Spanish (SRT)" };

describe("parseSubtitlePreference", () => {
  test("no or unknown mode is no preference (an older client: subtitles start off)", () => {
    expect(parseSubtitlePreference({})).toBeUndefined();
    expect(parseSubtitlePreference({ subMode: "always", subLangs: "en" })).toBeUndefined();
  });

  test("reads the mode, ranked languages, SDH and audio languages", () => {
    expect(parseSubtitlePreference({ subMode: "auto", subLangs: "en,fr", subSdh: "1", audioLangs: "ja" })).toEqual({
      mode: "auto",
      langs: ["en", "fr"],
      sdh: true,
      audioLangs: ["ja"],
    });
  });

  test("language lists drop non-languages and repeats in any spelling, and keep at most 8", () => {
    expect(parseLanguageList("en, und,eng,fre,fr-FR,,xx,pt-BR")).toEqual(["en", "fre", "pt-BR"]);
    expect(parseLanguageList("en,fr,de,es,it,pt,ja,ko,zh,ru")).toHaveLength(8);
  });
});

describe("resolveSubtitlePreference", () => {
  test("off never turns subtitles on", () => {
    expect(resolveSubtitlePreference([eng], pref({ mode: "off" }), "jpn", opts)).toBeUndefined();
  });

  test("on picks the first preferred language the item has, a full track over a forced one", () => {
    expect(resolveSubtitlePreference([engForced, fre, eng], pref({ langs: ["en", "fr"] }), "eng", opts)?.id).toBe(10);
    expect(resolveSubtitlePreference([engForced, fre, eng], pref({ langs: ["fr", "en"] }), "eng", opts)?.id).toBe(13);
    expect(resolveSubtitlePreference([fre, spa], pref({ langs: ["de", "es"] }), "eng", opts)?.id).toBe(14);
  });

  test("no track in any preferred language leaves subtitles off (#66)", () => {
    expect(resolveSubtitlePreference([fre, spa], pref({ langs: ["en", "de"] }), "eng", opts)).toBeUndefined();
    expect(resolveSubtitlePreference([eng], pref({ langs: [] }), "jpn", opts)).toBeUndefined();
  });

  test("a full track in a lower-ranked language beats a forced-only top language", () => {
    expect(resolveSubtitlePreference([engForced, fre], pref({ langs: ["en", "fr"] }), "eng", opts)?.id).toBe(13);
  });

  test("a forced track still shows when it is all the item has in a preferred language", () => {
    expect(resolveSubtitlePreference([engForced, spa], pref({ langs: ["en"] }), "eng", opts)?.id).toBe(12);
  });

  test("SDH follows the preference, by title or by Plex's hearing-impaired flag", () => {
    expect(resolveSubtitlePreference([engSdh, eng], pref({}), "eng", opts)?.id).toBe(10);
    expect(resolveSubtitlePreference([eng, engSdh], pref({ sdh: true }), "eng", opts)?.id).toBe(11);
    const flagged = { ...eng, id: 20, index: 7, displayTitle: "English (SRT)", hearingImpaired: true };
    expect(resolveSubtitlePreference([eng, flagged], pref({ sdh: true }), "eng", opts)?.id).toBe(20);
    expect(resolveSubtitlePreference([flagged, eng], pref({}), "eng", opts)?.id).toBe(10);
  });

  test("SDH preference is not outweighed by other words in the title", () => {
    const sdhSigns = { ...engSdh, id: 21, index: 1, codec: "pgs", displayTitle: "English SDH Signs (PGS)" };
    expect(resolveSubtitlePreference([eng, sdhSigns], pref({ sdh: true }), "eng", opts)?.id).toBe(21);
    const plainSigns = { ...eng, id: 22, index: 1, displayTitle: "English Signs (SRT)" };
    expect(resolveSubtitlePreference([engSdh, plainSigns], pref({}), "eng", opts)?.id).toBe(22);
  });

  test("forced-only shows only a forced track", () => {
    expect(resolveSubtitlePreference([eng, engForced], pref({ mode: "forced-only" }), "eng", opts)?.id).toBe(12);
    expect(resolveSubtitlePreference([eng, engSdh], pref({ mode: "forced-only" }), "eng", opts)).toBeUndefined();
  });

  test("auto turns subtitles on for audio in a language the user doesn't prefer", () => {
    expect(resolveSubtitlePreference([eng, engForced], pref({ mode: "auto" }), "jpn", opts)?.id).toBe(10);
  });

  test("auto shows only forced subtitles for audio in a preferred subtitle or audio language", () => {
    expect(resolveSubtitlePreference([eng, engForced], pref({ mode: "auto" }), "en-US", opts)?.id).toBe(12);
    expect(resolveSubtitlePreference([eng], pref({ mode: "auto" }), "eng", opts)).toBeUndefined();
    expect(resolveSubtitlePreference([eng], pref({ mode: "auto", audioLangs: ["ja"] }), "jpn", opts)).toBeUndefined();
  });

  test("auto treats audio of unknown language as understood", () => {
    expect(resolveSubtitlePreference([eng], pref({ mode: "auto" }), "und", opts)).toBeUndefined();
    expect(resolveSubtitlePreference([eng], pref({ mode: "auto" }), undefined, opts)).toBeUndefined();
  });

  test("among equal tracks, one the client draws itself beats one that burns, then file order", () => {
    const pgs = { ...eng, id: 30, index: 1, codec: "pgs", displayTitle: "English (PGS)" };
    const srtOnly = { label, native: (s: PlexSubtitleStream) => s.codec === "srt" };
    expect(resolveSubtitlePreference([pgs, eng], pref({}), "eng", srtOnly)?.id).toBe(10);
    expect(resolveSubtitlePreference([eng, pgs], pref({}), "eng", opts)?.id).toBe(30);
  });
});

describe("getPlaybackInfo applies the preference while nothing is picked", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const caps = { videoCodecs: ["h264"], audioCodecs: ["aac"], directContainers: ["mkv"] };
  const video = { id: 1, streamType: 1, index: 0, codec: "h264" };

  function fakePlex(audio: object[], subs: object[], audioCodec = "aac") {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
      if (url.pathname.startsWith("/library/metadata/")) {
        const part = { id: 88, key: "/library/parts/88/file.mkv", Stream: [video, ...audio, ...subs] };
        const media = { container: "mkv", videoCodec: "h264", audioCodec, Part: [part] };
        return new Response(JSON.stringify({ MediaContainer: { Metadata: [{ Media: [media] }] } }));
      }
      return new Response("{}");
    }) as typeof fetch;
    return calls;
  }

  const engAudio = { id: 2, streamType: 2, index: 1, codec: "aac", languageCode: "eng", selected: true };
  const jpnAudio = { id: 3, streamType: 2, index: 1, codec: "aac", languageCode: "jpn", selected: true };

  test("on: the preferred track is drawn natively on a direct play, with no Plex PUT", async () => {
    const calls = fakePlex([engAudio], [fre, eng]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitlePref: pref({}) });
    expect(info?.mode).toBe("direct");
    expect(info?.subtitle).toMatchObject({ streamId: "10", delivery: "embedded", sid: 1 });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  test("on: a burn client gets it burned in", async () => {
    fakePlex([engAudio], [eng]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitlePref: pref({}) });
    expect(info?.mode).toBe("hls");
    expect(info?.subtitle).toMatchObject({ streamId: "10", delivery: "burn" });
  });

  test("auto judges the audio that plays: Plex's selected track, or the requested one", async () => {
    fakePlex([jpnAudio, { ...engAudio, id: 4, index: 2, selected: false }], [eng]);
    const auto = pref({ mode: "auto" });
    const foreign = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitlePref: auto });
    expect(foreign?.subtitle?.streamId).toBe("10");
    const english = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, {
      caps,
      subtitleCaps: MPV,
      subtitlePref: auto,
      audioStreamId: "4",
    });
    expect(english?.subtitle).toBeUndefined();
  });

  test("auto judges the decodable companion audio that a direct play switches to", async () => {
    const dts = { id: 5, streamType: 2, index: 1, codec: "dts", languageCode: "eng", selected: true };
    const jpnAac = { id: 6, streamType: 2, index: 2, codec: "aac", languageCode: "jpn" };
    fakePlex([dts, jpnAac], [eng], "dts");
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitlePref: pref({ mode: "auto" }) });
    expect(info?.directAudio?.streamId).toBe("6");
    expect(info?.subtitle?.streamId).toBe("10");
  });

  test("auto judges Plex's default audio when its subtitle choice would send playback to a transcode", async () => {
    const jpnDts = { id: 7, streamType: 2, index: 1, codec: "dts", languageCode: "jpn", selected: true };
    const engAac = { id: 8, streamType: 2, index: 2, codec: "aac", languageCode: "eng" };
    const forcedPgs = { id: 40, streamType: 3, index: 3, codec: "pgs", languageCode: "eng", forced: 1, displayTitle: "Forced (English PGS)" };
    fakePlex([jpnDts, engAac], [forcedPgs, { ...eng, index: 4 }], "dts");
    // This client draws text only: the forced PGS would burn (a transcode with the Japanese default), so the full
    // English track is chosen, and it rides along with the direct play.
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, {
      caps,
      subtitleCaps: ["embedded-text"],
      subtitlePref: pref({ mode: "auto" }),
    });
    expect(info?.subtitle?.streamId).toBe("10");
  });

  test("a pick, Off, or a carry-over overrides the preference", async () => {
    fakePlex([engAudio], [eng, fre]);
    const on = pref({});
    const picked = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitlePref: on, subtitleStreamId: "13" });
    expect(picked?.subtitle?.streamId).toBe("13");
    const off = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitleCaps: MPV, subtitlePref: on, subtitleStreamId: "off" });
    expect(off?.subtitle).toBeUndefined();
    const carried = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, {
      caps,
      subtitleCaps: MPV,
      subtitlePref: on,
      subtitleStreamId: "999",
      subtitleLang: "fre",
    });
    expect(carried?.subtitle?.streamId).toBe("13");
  });

  test("no matching track: subtitles off, and the item still direct-plays", async () => {
    const calls = fakePlex([engAudio], [fre]);
    const info = await getPlaybackInfo("http://plex", "tok", "cid", "2", 0, { caps, subtitlePref: pref({}) });
    expect(info?.mode).toBe("direct");
    expect(info?.subtitle).toBeUndefined();
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });
});
