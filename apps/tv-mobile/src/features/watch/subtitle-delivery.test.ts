// Copied from apps/tv-native/src/features/watch/subtitle-delivery.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { describe, expect, test } from "bun:test";

import type { SubtitleDelivery } from "@/lib/api";

import { MPV_SUBTITLE_CAPS, subtitleCaps, subtitleForPlayer } from "./subtitle-delivery";

const base = { streamId: "9", codec: "srt", lang: "eng", label: "English (SRT)" };

describe("subtitleCaps", () => {
  test("sends mpv's formats when the player draws subtitles", () => {
    expect(subtitleCaps("auto", true)).toEqual(MPV_SUBTITLE_CAPS);
  });

  test("sends nothing on the embed video output, so the server burns in", () => {
    expect(subtitleCaps("auto", false)).toBeUndefined();
  });

  test("sends nothing when the device is set to always burn in", () => {
    expect(subtitleCaps("burn", true)).toBeUndefined();
    expect(subtitleCaps("burn", false)).toBeUndefined();
  });
});

describe("subtitleForPlayer", () => {
  test("an embedded track selects its sid", () => {
    const sub: SubtitleDelivery = { ...base, delivery: "embedded", sid: 3, ffIndex: 4 };
    expect(subtitleForPlayer(sub)).toEqual({ sid: 3, file: null });
  });

  test("a sidecar loads its file and selects the sid it becomes", () => {
    const url = "http://plex:32400/library/streams/7.srt?encoding=utf-8&X-Plex-Token=t";
    const sub: SubtitleDelivery = { ...base, delivery: "sidecar", format: "srt", url, sid: 5 };
    expect(subtitleForPlayer(sub)).toEqual({ sid: 5, file: url });
  });

  test("burn-in and no subtitle need nothing from the player", () => {
    expect(subtitleForPlayer({ ...base, delivery: "burn" })).toEqual({ sid: 0, file: null });
    expect(subtitleForPlayer(undefined)).toEqual({ sid: 0, file: null });
  });
});
