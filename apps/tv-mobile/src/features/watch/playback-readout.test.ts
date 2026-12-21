import { describe, expect, test } from "bun:test";

import { playbackReadout } from "./playback-readout";
import type { Delivery } from "./use-tv-player";

const base: Delivery = { mode: "direct", container: null, videoCodec: null, audioCodec: null, videoDecision: null, audioDecision: null, connection: null };

describe("playbackReadout", () => {
  test("a bare delivery shows only its mode", () => expect(playbackReadout(base)).toEqual([{ main: "Direct Play", accent: true }]));

  test("a remote transcode shows every chip in tv-native's order", () =>
    expect(
      playbackReadout({ ...base, mode: "hls", container: "mpegts", videoCodec: "hevc", videoDecision: "transcode", audioCodec: "eac3", audioDecision: "copy", connection: "remote", subtitle: { codec: "pgs", how: "burn" } }),
    ).toEqual([
      { main: "HLS Transcode", accent: true },
      { main: "MPEGTS" },
      { main: "HEVC", sub: "transcode" },
      { main: "EAC3", sub: "copy" },
      { main: "PGS SUBS", sub: "burned in" },
      { main: "REMOTE", accent: true },
    ]));

  test("progressive transcode, native subtitles and a local connection", () => {
    const chips = playbackReadout({ ...base, mode: "http", subtitle: { codec: "srt", how: "native" }, connection: "local" });
    expect(chips[0].main).toBe("Progressive Transcode");
    expect(chips).toContainEqual({ main: "SRT SUBS", sub: "native" });
    expect(chips.at(-1)).toEqual({ main: "LOCAL", accent: false });
  });

  test("a relay connection is tinted", () => expect(playbackReadout({ ...base, connection: "relay" }).at(-1)).toEqual({ main: "RELAY", accent: true }));
});
