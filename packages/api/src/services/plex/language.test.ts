import { describe, expect, test } from "bun:test";

import {
  labelSimilarity,
  languageBase,
  languageRegion,
  languageValue,
  pickTrackByLanguage,
  sameLanguage,
} from "./language";

describe("languageBase", () => {
  test("folds 639-1, 639-2/T, 639-2/B and BCP-47 onto one key", () => {
    for (const v of ["fr", "fre", "fra", "fr-FR", "FR", "fr_CA", "French"]) expect(languageBase(v)).toBe("fr");
    for (const v of ["de", "ger", "deu", "de-AT", "German"]) expect(languageBase(v)).toBe("de");
    for (const v of ["nl", "dut", "nld"]) expect(languageBase(v)).toBe("nl");
    for (const v of ["zh", "chi", "zho", "zh-Hant-TW", "cmn"]) expect(languageBase(v)).toBe("zh");
    for (const v of ["he", "heb", "iw"]) expect(languageBase(v)).toBe("he");
    expect(languageBase("eng")).toBe("en");
    expect(languageBase("por")).toBe("pt");
    expect(languageBase("pt-BR")).toBe("pt");
    expect(languageBase("es-419")).toBe("es");
  });

  test("Cantonese stays distinct from Mandarin/Chinese", () => {
    for (const v of ["yue", "zh-yue", "yue-HK"]) expect(languageBase(v)).toBe("yue");
    for (const v of ["cmn", "zh-cmn", "zh-CN"]) expect(languageBase(v)).toBe("zh");
    expect(sameLanguage("yue", "cmn")).toBe(false);
    expect(sameLanguage("yue", "chi")).toBe(false);
    expect(pickTrackByLanguage([{ id: "m", langs: ["cmn"] }], { lang: "yue" })).toBeNull();
  });

  test("missing and non-language codes name no language", () => {
    for (const v of [undefined, null, "", "  ", "und", "UND", "zxx", "mis", "mul", "unknown", "und-US"]) {
      expect(languageBase(v)).toBeNull();
    }
  });

  test("an unlisted but well-formed code is kept as itself", () => {
    expect(languageBase("haw")).toBe("haw");
    expect(languageBase("haw-US")).toBe("haw");
    expect(languageBase("not a code")).toBeNull();
  });
});

describe("languageValue", () => {
  test("keeps the most specific value that names a language", () => {
    expect(languageValue(["pt-BR", "por", "Portuguese"])).toBe("pt-BR");
    expect(languageValue([undefined, "eng", "English"])).toBe("eng");
    expect(languageValue(["und", "", "German"])).toBe("German");
    expect(languageValue([undefined, undefined, undefined])).toBe("und");
  });
});

describe("languageRegion", () => {
  test("reads the region subtag", () => {
    expect(languageRegion("pt-BR")).toBe("BR");
    expect(languageRegion("es-419")).toBe("419");
    expect(languageRegion("zh-Hant-TW")).toBe("TW");
    expect(languageRegion("por")).toBeNull();
    expect(languageRegion(undefined)).toBeNull();
  });
});

describe("sameLanguage", () => {
  test("matches spellings of one language, never a missing one", () => {
    expect(sameLanguage("ger", "deu")).toBe(true);
    expect(sameLanguage("fre", "fr-FR")).toBe(true);
    expect(sameLanguage("pt-BR", "por")).toBe(true);
    expect(sameLanguage("eng", "fre")).toBe(false);
    expect(sameLanguage("und", "und")).toBe(false);
    expect(sameLanguage(undefined, undefined)).toBe(false);
  });
});

describe("labelSimilarity", () => {
  test("SDH-ness and title words count, language and codec words don't", () => {
    expect(labelSimilarity("English (SRT)", "English (PGS)")).toBe(2);
    expect(labelSimilarity("English SDH (SRT)", "SDH - English (PGS)")).toBe(2);
    expect(labelSimilarity("English (SRT)", "English SDH (SRT)")).toBeLessThan(2);
    expect(labelSimilarity("Signs & Songs - English (ASS)", "Signs/Songs (English ASS)")).toBe(2);
    expect(labelSimilarity("Signs & Songs - English (ASS)", "Full - English (ASS)")).toBe(1);
  });
});

describe("pickTrackByLanguage", () => {
  type T = { id: string; langs: string[]; forced?: boolean; label?: string; native?: boolean };
  const ids = (t: T | null) => t?.id ?? null;

  test("matches across Plex and container spellings", () => {
    const tracks: T[] = [
      { id: "a", langs: ["eng"] },
      { id: "b", langs: ["ger"] },
    ];
    expect(ids(pickTrackByLanguage(tracks, { lang: "deu" }))).toBe("b");
    expect(ids(pickTrackByLanguage(tracks, { lang: "en-US" }))).toBe("a");
  });

  test("no track in the language, or no language asked, picks none", () => {
    const tracks: T[] = [{ id: "a", langs: ["eng"] }, { id: "s", langs: [] }];
    expect(pickTrackByLanguage(tracks, { lang: "fre" })).toBeNull();
    expect(pickTrackByLanguage(tracks, { lang: "und" })).toBeNull();
    expect(pickTrackByLanguage(tracks, { lang: undefined })).toBeNull();
  });

  test("a sidecar without a language never matches", () => {
    expect(pickTrackByLanguage([{ id: "s", langs: ["", "und"] }] as T[], { lang: "eng" })).toBeNull();
  });

  test("a full track beats a forced one, but a forced-only language still carries", () => {
    const both: T[] = [
      { id: "forced", langs: ["eng"], forced: true },
      { id: "full", langs: ["eng"] },
    ];
    expect(ids(pickTrackByLanguage(both, { lang: "eng", label: "English (SRT)" }))).toBe("full");
    expect(ids(pickTrackByLanguage([both[0]!], { lang: "eng" }))).toBe("forced");
  });

  test("a forced previous choice prefers a forced track", () => {
    const both: T[] = [
      { id: "full", langs: ["eng"], label: "English (SRT)" },
      { id: "forced", langs: ["eng"], forced: true, label: "English Forced (SRT)" },
    ];
    expect(ids(pickTrackByLanguage(both, { lang: "eng", label: "English (SRT Forced)" }))).toBe("forced");
    expect(ids(pickTrackByLanguage(both, { lang: "eng", forced: true }))).toBe("forced");
  });

  test("label similarity keeps SDH on SDH and plain on plain", () => {
    const tracks: T[] = [
      { id: "sdh", langs: ["eng"], label: "English SDH (SRT)" },
      { id: "plain", langs: ["eng"], label: "English (SRT)" },
    ];
    expect(ids(pickTrackByLanguage(tracks, { lang: "eng", label: "English SDH (PGS)" }))).toBe("sdh");
    expect(ids(pickTrackByLanguage(tracks, { lang: "eng", label: "English (PGS)" }))).toBe("plain");
  });

  test("similarity outranks rendering, rendering outranks source order", () => {
    const tracks: T[] = [
      { id: "burn-sdh", langs: ["eng"], label: "English SDH (PGS)" },
      { id: "native", langs: ["eng"], label: "English (SRT)", native: true },
      { id: "burn", langs: ["eng"], label: "English (PGS)" },
    ];
    expect(ids(pickTrackByLanguage(tracks, { lang: "eng", label: "English SDH (SRT)" }))).toBe("burn-sdh");
    expect(ids(pickTrackByLanguage(tracks, { lang: "eng", label: "English (SRT)" }))).toBe("native");
    expect(ids(pickTrackByLanguage([tracks[2]!, tracks[1]!], { lang: "eng" }))).toBe("native");
  });

  test("the same region wins between regional variants", () => {
    const tracks: T[] = [
      { id: "pt", langs: ["por", "pt-PT"], label: "Portuguese (SRT)" },
      { id: "br", langs: ["por", "pt-BR"], label: "Portuguese (SRT)" },
    ];
    expect(ids(pickTrackByLanguage(tracks, { lang: "pt-BR" }))).toBe("br");
    expect(ids(pickTrackByLanguage(tracks, { lang: "por" }))).toBe("pt");
  });

  test("ties keep source order", () => {
    const tracks: T[] = [
      { id: "first", langs: ["fre"] },
      { id: "second", langs: ["fra"] },
    ];
    expect(ids(pickTrackByLanguage(tracks, { lang: "fr" }))).toBe("first");
  });
});
