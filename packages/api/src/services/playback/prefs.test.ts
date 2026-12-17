import { describe, expect, test } from "bun:test";

import { playbackPrefsSchema } from "./prefs";

describe("playbackPrefsSchema", () => {
  test("missing fields take their defaults", () => {
    expect(playbackPrefsSchema.parse({})).toEqual({ subtitleMode: "off", subtitleLangs: [], preferSdh: false, audioLangs: [] });
  });

  test("language lists keep the user's order and drop non-languages and repeats in any spelling", () => {
    const parsed = playbackPrefsSchema.parse({ subtitleMode: "on", subtitleLangs: ["fr", "en", "fre", "und", "nope!"], audioLangs: ["ja"] });
    expect(parsed.subtitleLangs).toEqual(["fr", "en"]);
    expect(parsed.audioLangs).toEqual(["ja"]);
  });

  test("more than eight languages is rejected rather than cut short", () => {
    const nine = ["en", "es", "fr", "de", "it", "pt", "nl", "sv", "no"];
    expect(playbackPrefsSchema.safeParse({ subtitleLangs: nine }).success).toBe(false);
    expect(playbackPrefsSchema.safeParse({ subtitleLangs: nine.slice(0, 8) }).success).toBe(true);
  });

  test("an unknown mode or a wrong type is rejected", () => {
    expect(playbackPrefsSchema.safeParse({ subtitleMode: "always" }).success).toBe(false);
    expect(playbackPrefsSchema.safeParse({ preferSdh: "yes" }).success).toBe(false);
    expect(playbackPrefsSchema.safeParse(null).success).toBe(false);
  });
});
