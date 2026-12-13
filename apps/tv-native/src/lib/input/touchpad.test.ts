/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { createSwipeStepper, DEFAULT_STEPPER_CONFIG, type Dir, type PanSample, type StepperConfig, type SwipePolicy, type SwipeTarget } from "./touchpad";

// Unit-sized surface: 1000 points = one full swipe on both axes, so translations read as thousandths of the surface.
const CONFIG: StepperConfig = { ...DEFAULT_STEPPER_CONFIG, pointsPerWidth: 1000, pointsPerHeight: 1000 };
const LIST: SwipePolicy = { stepDist: 0.2, minIntervalMs: 100, maxSteps: 10, momentum: 0 };

/** A stepper on a fake clock. `advance` runs due timers in time order. */
function rig(opts: { policy?: SwipePolicy | null; config?: Partial<StepperConfig> } = {}) {
  let now = 1000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const out: Array<[Dir, boolean, number]> = [];
  let target: SwipeTarget = { id: "zone", policy: opts.policy === undefined ? LIST : opts.policy };
  const s = createSwipeStepper({
    config: { ...CONFIG, ...opts.config },
    target: () => target,
    emit: (d, fresh) => out.push([d, fresh, now]),
    now: () => now,
    setTimer: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (h) => void timers.delete(h as number),
  });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const e of timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  };
  /** A straight stroke from 0 to (x, y) in `n` samples `dtMs` apart, ending with a lift at velocity (vx, vy). */
  const stroke = (x: number, y: number, o: { n?: number; dtMs?: number; vx?: number; vy?: number; lift?: boolean } = {}) => {
    const n = o.n ?? 10;
    const dt = o.dtMs ?? 16;
    const v = (k: number, total: number) => (total / n) * (1000 / dt) * (k <= n ? 1 : 0);
    s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    for (let i = 1; i <= n; i++) {
      advance(dt);
      s.pan({ phase: "move", x: (x * i) / n, y: (y * i) / n, vx: v(i, x), vy: v(i, y) });
    }
    if (o.lift !== false) s.pan({ phase: "end", x, y, vx: o.vx ?? 0, vy: o.vy ?? 0 } as PanSample);
  };
  return { s, out, advance, stroke, setTarget: (t: SwipeTarget) => (target = t), dirs: () => out.map((o) => o[0]) };
}

describe("dead zone and axis lock", () => {
  test("a resting thumb or a short brush does nothing", () => {
    const r = rig();
    r.stroke(50, 30, { n: 4, dtMs: 40 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("a diagonal never fires", () => {
    const r = rig();
    r.stroke(400, 400, { dtMs: 40 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("a gesture stays on the axis it locked to, even if it curves", () => {
    const r = rig();
    r.s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    r.advance(30);
    r.s.pan({ phase: "move", x: 0, y: 210, vx: 0, vy: 0 });
    r.advance(200);
    r.s.pan({ phase: "move", x: 600, y: 230, vx: 0, vy: 0 });
    r.s.pan({ phase: "end", x: 600, y: 230, vx: 0, vy: 0 });
    r.advance(1000);
    expect(r.dirs()).toEqual(["down"]);
  });
});

describe("distance to steps", () => {
  test("a slow stroke steps once per step distance, the first one fresh", () => {
    const r = rig();
    r.stroke(0, 650, { n: 20, dtMs: 50 });
    r.advance(2000);
    expect(r.out.map((o) => [o[0], o[1]])).toEqual([
      ["down", true],
      ["down", false],
      ["down", false],
    ]);
  });

  test("steps never come closer together than the zone's interval", () => {
    const r = rig({ config: { gainMax: 1 } });
    r.stroke(0, -800, { n: 4, dtMs: 10 });
    r.advance(2000);
    const times = r.out.map((o) => o[2]);
    expect(r.dirs()).toEqual(["up", "up", "up"]);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(100);
  });

  test("the queue is short: a burst can't build up a backlog", () => {
    const r = rig({ policy: { ...LIST, stepDist: 0.05, maxSteps: 50 }, config: { gainMax: 1 } });
    r.stroke(1000, 0, { n: 1, dtMs: 10 });
    r.advance(5000);
    expect(r.out.length).toBe(1 + CONFIG.maxQueue);
  });

  test("a gesture never makes more than maxSteps", () => {
    const r = rig({ policy: { ...LIST, maxSteps: 2 } });
    r.stroke(1000, 0, { n: 40, dtMs: 50 });
    r.advance(2000);
    expect(r.dirs()).toEqual(["right", "right"]);
  });

  test("a faster stroke covers more ground per distance (the velocity curve)", () => {
    const slow = rig({ policy: { ...LIST, maxSteps: 50, minIntervalMs: 0 } });
    slow.stroke(0, 800, { n: 40, dtMs: 50 });
    slow.advance(2000);
    const fast = rig({ policy: { ...LIST, maxSteps: 50, minIntervalMs: 0 }, config: { maxQueue: 50 } });
    fast.stroke(0, 800, { n: 8, dtMs: 10 });
    fast.advance(2000);
    expect(fast.out.length).toBeGreaterThan(slow.out.length);
  });

  test("reversing takes extra travel, so settling at the end of a stroke doesn't step back", () => {
    const r = rig();
    r.s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    for (const y of [100, 210, 150, 100]) {
      r.advance(150);
      r.s.pan({ phase: "move", x: 0, y, vx: 0, vy: 0 });
    }
    r.advance(150);
    r.s.pan({ phase: "move", x: 0, y: -100, vx: 0, vy: 0 });
    r.s.pan({ phase: "end", x: 0, y: -100, vx: 0, vy: 0 });
    r.advance(1000);
    expect(r.dirs()).toEqual(["down", "up"]);
  });

  test("sensitivity scales the distance", () => {
    const r = rig({ config: { distanceScale: 1.35 } });
    r.stroke(0, 250, { n: 10, dtMs: 50 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("a zone limited to one axis ignores the other", () => {
    const r = rig({ policy: { ...LIST, axes: "horizontal" } });
    r.stroke(0, 800, { n: 20, dtMs: 50 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("a horizontal gesture uses the zone's horizontal pacing", () => {
    const r = rig({ policy: { ...LIST, horizontal: { stepDist: 0.4, minIntervalMs: 100, maxSteps: 10, momentum: 0 } } });
    r.stroke(900, 0, { n: 20, dtMs: 50 });
    r.advance(1000);
    expect(r.dirs()).toEqual(["right", "right"]);
  });

  test("no zone taking swipes: nothing happens", () => {
    const r = rig({ policy: null });
    r.stroke(0, 900, { n: 20, dtMs: 50 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });
});

describe("momentum", () => {
  const MOMENTUM: SwipePolicy = { ...LIST, maxSteps: 30, momentum: 5 };

  test("a fast lift adds steps that slow down", () => {
    const r = rig({ policy: MOMENTUM });
    r.stroke(0, 300, { n: 10, dtMs: 50, lift: false });
    r.advance(100);
    expect(r.out.length).toBe(1);
    r.s.pan({ phase: "end", x: 0, y: 300, vx: 0, vy: 6000 });
    r.advance(5000);
    const extra = r.out.slice(1);
    expect(extra.length).toBe(5);
    expect(extra.every((o) => o[0] === "down" && !o[1])).toBe(true);
    const times = extra.map((o) => o[2]);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]!);
  });

  test("a slow lift, or one against the stroke, adds nothing", () => {
    const r = rig({ policy: MOMENTUM });
    r.stroke(0, 300, { n: 10, dtMs: 50, vy: 500 });
    r.stroke(0, 300, { n: 10, dtMs: 50, vy: -6000 });
    r.advance(5000);
    expect(r.out.length).toBe(2);
  });

  test("any touch or press stops it at once", () => {
    const r = rig({ policy: MOMENTUM });
    r.stroke(0, 300, { n: 10, dtMs: 50, vy: 6000 });
    r.advance(150);
    const before = r.out.length;
    r.s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    r.advance(5000);
    expect(r.out.length).toBe(before);

    const p = rig({ policy: MOMENTUM });
    p.stroke(0, 300, { n: 10, dtMs: 50, vy: 6000 });
    p.advance(150);
    const n = p.out.length;
    p.s.press("ok");
    p.advance(5000);
    expect(p.out.length).toBe(n);
  });

  test("a zone without momentum gets none", () => {
    const r = rig();
    r.stroke(0, 300, { n: 10, dtMs: 50, vy: 6000 });
    r.advance(5000);
    expect(r.out.length).toBe(1);
  });
});

describe("buttons, holds and zone changes", () => {
  test("an edge click the same way right after a swipe step is swallowed; others pass", () => {
    const r = rig();
    r.stroke(0, 300, { n: 10, dtMs: 10, lift: false });
    expect(r.dirs()).toEqual(["down"]);
    expect(r.s.press("down")).toBe(true);
    expect(r.s.press("up")).toBe(false);
    r.advance(500);
    expect(r.s.press("down")).toBe(false);
  });

  test("a press ends the gesture in progress", () => {
    const r = rig();
    r.stroke(0, 250, { n: 10, dtMs: 50, lift: false });
    r.s.press("ok");
    r.s.pan({ phase: "move", x: 0, y: 900, vx: 0, vy: 0 });
    r.advance(1000);
    expect(r.dirs()).toEqual(["down"]);
  });

  test("no steps from a touch that starts right after a click", () => {
    const r = rig();
    r.s.press("ok");
    r.stroke(0, 500, { n: 2, dtMs: 20 });
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("nothing while a press-and-hold runs", () => {
    const r = rig();
    r.s.suspend(true);
    r.stroke(0, 900, { n: 20, dtMs: 50 });
    r.s.suspend(false);
    r.advance(1000);
    expect(r.out).toEqual([]);
  });

  test("when the zone in charge changes mid-gesture, the rest is dropped", () => {
    const r = rig();
    r.stroke(0, 250, { n: 10, dtMs: 50, lift: false });
    r.setTarget({ id: "surf", policy: LIST });
    r.s.pan({ phase: "move", x: 0, y: 900, vx: 0, vy: 0 });
    r.advance(1000);
    expect(r.dirs()).toEqual(["down"]);
  });

  test("a pan that goes silent (cancelled) ends without momentum; a later sample starts a fresh gesture from where it is", () => {
    const r = rig({ policy: { ...LIST, momentum: 5 } });
    r.stroke(0, 250, { n: 10, dtMs: 50, lift: false });
    r.advance(1000);
    r.s.pan({ phase: "move", x: 0, y: 250, vx: 0, vy: 0 });
    r.s.pan({ phase: "move", x: 0, y: 500, vx: 0, vy: 0 });
    r.advance(1000);
    expect(r.out.map((o) => [o[0], o[1]])).toEqual([
      ["down", true],
      ["down", true],
    ]);
  });

  test("a pan that goes silent drops the steps still queued", () => {
    const r = rig({ policy: { ...LIST, stepDist: 0.1, minIntervalMs: 110 }, config: { gainMax: 1 } });
    r.s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    r.advance(10);
    r.s.pan({ phase: "move", x: 0, y: 450, vx: 0, vy: 0 });
    r.advance(2000);
    // One step at once, two more paced at 110 ms; the idle timeout (250 ms) drops the fourth.
    expect(r.out.map((o) => o[2] - r.out[0]![2])).toEqual([0, 110, 220]);
  });

  test("steps queued for one area never land in the next (same layer, new area)", () => {
    const r = rig({ config: { gainMax: 1 } });
    const grid = { ...LIST };
    r.setTarget({ id: "guide", area: LIST, policy: LIST });
    r.s.pan({ phase: "begin", x: 0, y: 0, vx: 0, vy: 0 });
    r.advance(10);
    r.s.pan({ phase: "move", x: 700, y: 0, vx: 0, vy: 0 });
    // The first step moved focus into another area of the same layer.
    r.setTarget({ id: "guide", area: grid, policy: grid });
    r.advance(2000);
    expect(r.dirs()).toEqual(["right"]);
  });

  test("reset drops anything queued", () => {
    const r = rig({ policy: { ...LIST, maxSteps: 10 }, config: { gainMax: 1 } });
    r.stroke(0, 800, { n: 1, dtMs: 10 });
    r.s.reset();
    r.advance(2000);
    expect(r.out.length).toBe(1);
  });
});
