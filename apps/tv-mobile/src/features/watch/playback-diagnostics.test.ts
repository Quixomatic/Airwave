// Copied from apps/tv-native/src/features/watch/playback-diagnostics.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { describe, expect, test } from "bun:test";

import { buildDiagnostics, type DiagnosticsSnapshot, EventLog, sessionKey } from "./playback-diagnostics";

const S = sessionKey("http://192.168.1.50:36021", "token-a");

describe("EventLog", () => {
  test("keeps only the newest events, timed relative to now", () => {
    const log = new EventLog(3);
    for (let i = 0; i < 5; i++) log.note(`e${i}`, S, 1_000 + i * 1_000);
    expect(log.snapshot(S, 6_000)).toEqual([
      { t: -3, e: "e2" },
      { t: -2, e: "e3" },
      { t: -1, e: "e4" },
    ]);
  });

  test("collapses consecutive repeats into a count", () => {
    const log = new EventLog();
    log.note("program end → roll over", S, 1_000);
    log.note("program end → roll over", S, 1_500);
    log.note("program end → roll over", S, 2_000);
    log.note("first frame", S, 3_000);
    expect(log.snapshot(S, 4_000)).toEqual([
      { t: -3, e: "program end → roll over ×3" },
      { t: -1, e: "first frame" },
    ]);
  });

  test("events from a previous sign-in or server are never returned", () => {
    const log = new EventLog();
    log.note("load direct @0s local", S, 1_000);
    expect(log.snapshot(sessionKey("http://192.168.1.50:36021", "token-b"), 2_000)).toEqual([]);
    log.note("first frame", S, 3_000);
    expect(log.snapshot(sessionKey("https://other.example", "token-a"), 4_000)).toEqual([]);
    log.note("first frame", S, 5_000);
    expect(log.snapshot(sessionKey("http://192.168.1.50:36021", null), 6_000)).toEqual([]);
  });

  test("a new session's events start fresh, and clear() empties the buffer", () => {
    const log = new EventLog();
    const other = sessionKey("http://192.168.1.50:36021", "token-b");
    log.note("old", S, 1_000);
    log.note("new", other, 2_000);
    expect(log.snapshot(other, 3_000)).toEqual([{ t: -1, e: "new" }]);
    log.clear();
    expect(log.snapshot(other, 4_000)).toEqual([]);
  });
});

describe("buildDiagnostics", () => {
  const base: DiagnosticsSnapshot = {
    appVersion: "0.17.0",
    os: "ios",
    osVersion: "26.1",
    kind: "PROGRAM",
    effectiveS: 10_000 + 1_310.25,
    slotStartS: 10_000,
    slotEndS: 10_000 + 1_320,
    positionS: 1_310.2,
    mediaDurationS: 1_312,
    offsetS: 0,
    paused: false,
    buffering: false,
    transitioning: true,
    baselineReady: true,
    msSinceProgress: 12_400,
    mode: "direct",
    events: [{ t: -12.4, e: "progress stopped" }],
  };

  test("derives program position/remaining and the media vs slot length", () => {
    const d = buildDiagnostics(base);
    expect(d.os).toBe("ios 26.1");
    expect(d.programPositionS).toBe(1310.3);
    expect(d.programRemainingS).toBe(9.8);
    expect(d.slotDurationS).toBe(1320);
    expect(d.mediaDurationS).toBe(1312);
    expect(d.programChangeInProgress).toBe(true);
    expect(d.sinceLastProgressS).toBe(12.4);
  });

  test("outside a slot the program fields are null", () => {
    const d = buildDiagnostics({ ...base, kind: null, effectiveS: null, slotStartS: null, slotEndS: null, mediaDurationS: 0 });
    expect(d.programPositionS).toBeNull();
    expect(d.programRemainingS).toBeNull();
    expect(d.mediaDurationS).toBeNull();
  });
});
