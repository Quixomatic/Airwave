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

  test("an unknown mode or a wrong type is rejected", () => {
    expect(playbackPrefsSchema.safeParse({ subtitleMode: "always" }).success).toBe(false);
    expect(playbackPrefsSchema.safeParse({ preferSdh: "yes" }).success).toBe(false);
    expect(playbackPrefsSchema.safeParse(null).success).toBe(false);
  });
});
