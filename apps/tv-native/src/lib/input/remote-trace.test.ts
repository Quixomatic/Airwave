/// <reference types="bun" />
import { beforeEach, describe, expect, test } from "bun:test";

import { edgeClickDoubles, getTrace, median, panGestures, panIntervalMs, recordTraceEvent, startTrace, stopTrace, type TraceEvent } from "./remote-trace";

const pan = (t: number, state: string, x: number, y: number, vx = 0, vy = 0): TraceEvent => ({ t, type: "pan", state, x, y, vx, vy });

describe("recording", () => {
  beforeEach(() => stopTrace());

  test("records nothing until a trace starts", () => {
    startTrace();
    stopTrace();
    recordTraceEvent({ eventType: "up", eventKeyAction: 1 }, 1);
    expect(getTrace()).toEqual([]);
  });

  test("keeps the raw fields of key and pan events", () => {
    startTrace();
    recordTraceEvent({ eventType: "select", eventKeyAction: 1 }, 5);
    recordTraceEvent({ eventType: "pan", body: { state: "Changed", x: 12, y: -3, velocityX: 400, velocityY: -20 } }, 9);
    expect(getTrace()).toEqual([
      { t: 5, type: "select", action: 1 },
      { t: 9, type: "pan", state: "Changed", x: 12, y: -3, vx: 400, vy: -20 },
    ]);
  });
});

describe("panGestures", () => {
  test("one gesture per Began..Ended, with its extent and peak speed", () => {
    const g = panGestures([pan(0, "Began", 0, 0), pan(16, "Changed", 300, 20, 900, 10), pan(32, "Changed", 600, -10, 1200, 0), pan(48, "Ended", 580, 5, 200, 0)]);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ durationMs: 48, endX: 580, endY: 5, maxAbsX: 600, maxAbsY: 20, peakAbsVx: 1200, events: 4, ended: true });
  });

  test("a cancelled pan (no Ended) is closed by the next touch", () => {
    const g = panGestures([pan(0, "Began", 0, 0), pan(16, "Changed", 40, 0), pan(1000, "Began", 0, 0), pan(1016, "Ended", 0, 90)]);
    expect(g.map((x) => [x.ended, x.maxDist])).toEqual([
      [false, 40],
      [true, 90],
    ]);
  });

  test("a thumb pausing mid-swipe stays one gesture", () => {
    const g = panGestures([pan(0, "Began", 0, 0), pan(16, "Changed", 100, 0), pan(600, "Changed", 600, 0), pan(616, "Ended", 600, 0)]);
    expect(g.map((x) => [x.ended, x.maxAbsX])).toEqual([[true, 600]]);
  });

  test("ignores everything that is not a pan", () => {
    expect(panGestures([{ t: 0, type: "select", action: 1 }])).toEqual([]);
  });
});

describe("edgeClickDoubles", () => {
  test("pairs an edge click with a same-direction swipe inside the window, once each", () => {
    const r = edgeClickDoubles([
      { t: 100, type: "swipeRight" },
      { t: 250, type: "right", action: 1 },
      { t: 1000, type: "right", action: 1 },
      { t: 2000, type: "swipeDown" },
      { t: 2100, type: "up", action: 1 },
    ]);
    expect(r).toEqual({ presses: 3, swipes: 2, doubled: 1, offsetsMs: [-150] });
  });

  test("the press-start half of a press is not counted as a second press", () => {
    expect(edgeClickDoubles([{ t: 0, type: "down", action: 0 }, { t: 90, type: "down", action: 1 }]).presses).toBe(1);
  });
});

test("median and the pan delivery interval", () => {
  expect(median([])).toBe(0);
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(panIntervalMs([pan(0, "Changed", 0, 0), pan(16, "Changed", 0, 0), pan(34, "Changed", 0, 0), pan(900, "Changed", 0, 0)])).toBe(17);
});
