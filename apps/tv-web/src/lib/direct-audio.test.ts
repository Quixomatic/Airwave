import { describe, expect, test } from "bun:test";

import { directAudioCandidates } from "./direct-audio";

describe("directAudioCandidates", () => {
  test("the server's index comes first when the browser's track there is in the requested language", () => {
    expect(directAudioCandidates(["en", "ja"], { audioIndex: 1, lang: "jpn", langBase: "ja" })).toEqual([1]);
  });

  test("a reordered browser list never starts on another language: the same-language track is tried first", () => {
    expect(directAudioCandidates(["en", "ja"], { audioIndex: 0, lang: "jpn", langBase: "ja" })).toEqual([1]);
  });

  test("tracks with no language follow the same-language ones", () => {
    expect(directAudioCandidates(["", "en", "ja"], { audioIndex: 0, lang: "jpn", langBase: "ja" })).toEqual([0, 2]);
    expect(directAudioCandidates(["en", "", "ja"], { audioIndex: 0, lang: "jpn", langBase: "ja" })).toEqual([2, 1]);
  });

  test("three-letter browser languages match too", () => {
    expect(directAudioCandidates(["eng", "jpn"], { audioIndex: 0, lang: "jpn", langBase: "ja" })).toEqual([1]);
  });

  test("an older server without langBase still matches a two-letter prefix", () => {
    expect(directAudioCandidates(["en-US", "fr"], { audioIndex: 1, lang: "eng" })).toEqual([0]);
  });

  test("when no browser track names the language, every track is a candidate, the server's index first", () => {
    expect(directAudioCandidates(["de", "fr"], { audioIndex: 1, lang: "jpn", langBase: "ja" })).toEqual([1, 0]);
    expect(directAudioCandidates(["und", "fr"], { audioIndex: 1, lang: "jpn", langBase: "ja" })).toEqual([1, 0]);
    expect(directAudioCandidates([], { audioIndex: 0, lang: "jpn" })).toEqual([]);
  });
});
