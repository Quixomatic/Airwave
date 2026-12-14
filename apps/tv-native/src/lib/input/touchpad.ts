/**
 * The touchpad swipe stepper: turns a continuous pan on the Siri Remote touch surface into paced, discrete directional steps for
 * the input dispatcher. It is pure (clock and timers are injected) so it can be tested with synthesized gestures.
 *
 * Model, per gesture (touch-down to lift):
 *  - Nothing happens until the thumb has moved past a dead zone, so resting a thumb, picking the remote up or the wobble of a
 *    click never navigates.
 *  - The gesture then locks to the axis it clearly moves along (a diagonal never fires), and stays on it until the thumb lifts.
 *  - Each stepDist of travel along that axis is one step. Faster movement shortens the distance (a velocity curve), and reversing
 *    needs a little extra travel (hysteresis), so a thumb settling at the end of a swipe doesn't step back.
 *  - Steps go out through a pacing queue: never closer together than the zone's minIntervalMs, never more than its maxSteps per
 *    gesture, and a short queue so a slow UI can't build up a backlog.
 *  - A fast lift can add momentum steps that slow down as they go. Any new touch, any button press, or a change of the zone in
 *    charge stops them at once.
 *  - The first step of a gesture is "fresh". Zones act on transitions (into the sidebar, opening the panel, ...) only for a
 *    fresh step, so one long swipe stops at the edge of a list instead of jumping into the next area.
 */
export type Dir = "up" | "down" | "left" | "right";

/** How a zone wants swipes paced. Distances are in touch-surface units: a full-width swipe is 1. */
export type SwipePolicy = {
  /** Travel per step. */
  stepDist: number;
  /** Minimum time between two steps. */
  minIntervalMs: number;
  /** Most steps one gesture can produce, momentum included. */
  maxSteps: number;
  /** Most momentum steps a fast lift can add (0: none). */
  momentum: number;
  /** Which axes this zone navigates. A gesture locked to another axis does nothing. Default: both. */
  axes?: "both" | "vertical" | "horizontal";
  /** Different pacing for a gesture locked to the horizontal axis (e.g. guide programs vs rows). */
  horizontal?: Omit<SwipePolicy, "axes" | "horizontal">;
};

export type StepperConfig = {
  /** Root-view points per unit of travel. The height is a measured full-height swipe on a Siri Remote (about 1555); the width is
   *  kept above the measured full width (about 1473), which makes horizontal steps a little less sensitive by choice. */
  pointsPerWidth: number;
  pointsPerHeight: number;
  /** Travel before anything happens, in units. */
  deadzone: number;
  /** The major axis must be this many times the minor one to lock. */
  lockRatio: number;
  /** Reversing direction takes this many step distances. */
  reverseFactor: number;
  /** Velocity curve: steps shorten by 1 + gainK * (speed - gainV0), up to gainMax times. Speeds in units per second. */
  gainV0: number;
  gainK: number;
  gainMax: number;
  /** A lift faster than this (units/s) is a fling; momentum steps = min(policy.momentum, 1 + (speed - flingV) * flingK). */
  flingV: number;
  flingK: number;
  /** Each momentum step waits this much longer than the one before. */
  flingDecay: number;
  /** Steps waiting to go out, at most. */
  maxQueue: number;
  /** A gesture that sends nothing for this long is over (a cancelled pan sends no end event). */
  idleMs: number;
  /** An arrow click in the direction of a swipe step this recent is the same intent: it is swallowed. */
  dedupeMs: number;
  /** No swipe steps this soon after a click (the thumb moves as it clicks). */
  pressGuardMs: number;
  /** User sensitivity: multiplies stepDist and the dead zone (lower = more sensitive). */
  distanceScale: number;
};

export const DEFAULT_STEPPER_CONFIG: StepperConfig = {
  pointsPerWidth: 1920,
  pointsPerHeight: 1555,
  deadzone: 0.08,
  lockRatio: 1.6,
  reverseFactor: 1.5,
  gainV0: 1.5,
  gainK: 0.35,
  gainMax: 2.5,
  flingV: 2.5,
  flingK: 2,
  flingDecay: 1.2,
  maxQueue: 3,
  idleMs: 250,
  dedupeMs: 200,
  pressGuardMs: 150,
  distanceScale: 1,
};

export type PanPhase = "begin" | "move" | "end";
/** One pan sample: translation since touch-down (root-view points) and velocity (points/s). */
export type PanSample = { phase: PanPhase; x: number; y: number; vx: number; vy: number };

/**
 * The zone in charge: its identity, the area within it (a change of either mid-gesture stops the gesture and drops anything pending, so
 * steps queued for one area never land in the next) and its policy (null: swipes off).
 */
export type SwipeTarget = { id: unknown; area?: unknown; policy: SwipePolicy | null };

export type StepperDeps = {
  config: StepperConfig;
  target: () => SwipeTarget;
  emit: (dir: Dir, fresh: boolean) => void;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
};

export type SwipeStepper = {
  pan: (s: PanSample) => void;
  /** A button event. Returns true when it should be swallowed (an edge click duplicating a swipe step). */
  press: (key: string) => boolean;
  /** Pause while a press-and-hold runs. */
  suspend: (on: boolean) => void;
  /** Drop everything (the setting was turned off, the app went to the background, ...). */
  reset: () => void;
};

type Gesture = {
  target: SwipeTarget;
  policy: SwipePolicy;
  axis: "x" | "y" | null;
  dead: boolean;
  anchor: number;
  lastDir: Dir | null;
  /** Steps of this gesture already emitted or queued. */
  count: number;
  emitted: number;
  /** Translation at the gesture's start: a gesture picked up mid-pan (after the idle timeout) measures from there. */
  ox: number;
  oy: number;
};

const dirOf = (axis: "x" | "y", sign: number): Dir => (axis === "x" ? (sign > 0 ? "right" : "left") : sign > 0 ? "down" : "up");
const ARROWS = new Set(["up", "down", "left", "right"]);

export function createSwipeStepper(deps: StepperDeps): SwipeStepper {
  const { config: c } = deps;
  let g: Gesture | null = null;
  let queue: Dir[] = [];
  let drainTimer: unknown = null;
  let idleTimer: unknown = null;
  let momentumLeft = 0;
  let momentumDir: Dir | null = null;
  let momentumWait = 0;
  let lastEmitAt = -Infinity;
  let lastEmitDir: Dir | null = null;
  let lastPressAt = -Infinity;
  let suspended = false;

  const clearDrain = () => {
    if (drainTimer !== null) deps.clearTimer(drainTimer);
    drainTimer = null;
  };
  const clearIdle = () => {
    if (idleTimer !== null) deps.clearTimer(idleTimer);
    idleTimer = null;
  };
  const stopOutput = () => {
    queue = [];
    momentumLeft = 0;
    momentumDir = null;
    clearDrain();
  };
  const endGesture = () => {
    clearIdle();
    g = null;
  };

  /** Still the same zone in charge? If not, the gesture and anything pending is dropped. */
  const sameTarget = (gesture: Gesture) => {
    const t = deps.target();
    return t.id === gesture.target.id && t.area === gesture.target.area;
  };

  const schedule = () => {
    if (drainTimer !== null) return;
    if (queue.length) {
      const wait = Math.max(0, lastEmitAt + (current?.policy.minIntervalMs ?? 0) - deps.now());
      drainTimer = deps.setTimer(drain, wait);
    } else if (momentumLeft > 0) {
      drainTimer = deps.setTimer(drain, momentumWait);
    }
  };

  // The gesture whose steps are going out (kept after lift so momentum and the queue can finish).
  let current: Gesture | null = null;

  const drain = () => {
    drainTimer = null;
    const gesture = current;
    if (!gesture || !sameTarget(gesture)) {
      stopOutput();
      if (g && gesture === g) g.dead = true;
      return;
    }
    let dir: Dir | undefined = queue.shift();
    if (!dir && momentumLeft > 0 && momentumDir) {
      dir = momentumDir;
      momentumLeft -= 1;
      momentumWait *= c.flingDecay;
    }
    if (!dir) return;
    const fresh = gesture.emitted === 0;
    gesture.emitted += 1;
    lastEmitAt = deps.now();
    lastEmitDir = dir;
    deps.emit(dir, fresh);
    schedule();
  };

  const enqueue = (gesture: Gesture, dir: Dir) => {
    if (gesture.count >= gesture.policy.maxSteps) return;
    if (queue.length >= c.maxQueue) return;
    gesture.count += 1;
    queue.push(dir);
    if (drainTimer === null && deps.now() - lastEmitAt >= gesture.policy.minIntervalMs) drain();
    else schedule();
  };

  const armIdle = () => {
    clearIdle();
    idleTimer = deps.setTimer(() => {
      // The pan went silent without a lift (a cancelled pan sends nothing): the gesture is over and nothing pending goes out.
      idleTimer = null;
      g = null;
      current = null;
      stopOutput();
    }, c.idleMs);
  };

  const begin = (ox = 0, oy = 0) => {
    stopOutput();
    endGesture();
    const target = deps.target();
    const blocked = suspended || !target.policy || deps.now() - lastPressAt < c.pressGuardMs;
    g = {
      target,
      policy: target.policy ?? { stepDist: 1, minIntervalMs: 0, maxSteps: 0, momentum: 0 },
      axis: null,
      dead: blocked,
      anchor: 0,
      lastDir: null,
      count: 0,
      emitted: 0,
      ox,
      oy,
    };
    current = g;
    armIdle();
  };

  const move = (s: PanSample) => {
    if (!g) begin(s.x, s.y);
    const gesture = g!;
    armIdle();
    if (gesture.dead || suspended) return;
    if (!sameTarget(gesture)) {
      gesture.dead = true;
      stopOutput();
      return;
    }
    const ux = (s.x - gesture.ox) / c.pointsPerWidth;
    const uy = (s.y - gesture.oy) / c.pointsPerHeight;
    if (!gesture.axis) {
      if (Math.hypot(ux, uy) < c.deadzone * c.distanceScale) return;
      if (Math.abs(ux) >= c.lockRatio * Math.abs(uy)) gesture.axis = "x";
      else if (Math.abs(uy) >= c.lockRatio * Math.abs(ux)) gesture.axis = "y";
      else return;
      const axes = gesture.policy.axes ?? "both";
      if ((axes === "vertical" && gesture.axis === "x") || (axes === "horizontal" && gesture.axis === "y")) {
        gesture.dead = true;
        return;
      }
      if (gesture.axis === "x" && gesture.policy.horizontal) gesture.policy = gesture.policy.horizontal;
    }
    const axis = gesture.axis;
    const pos = axis === "x" ? ux : uy;
    const speed = Math.abs(axis === "x" ? s.vx / c.pointsPerWidth : s.vy / c.pointsPerHeight);
    const gain = Math.min(c.gainMax, Math.max(1, 1 + c.gainK * (speed - c.gainV0)));
    const step = (gesture.policy.stepDist * c.distanceScale) / gain;
    for (let guard = 0; guard < 64; guard++) {
      const d = pos - gesture.anchor;
      const sign = Math.sign(d);
      if (sign === 0) break;
      const dir = dirOf(axis, sign);
      const reversing = gesture.lastDir !== null && dir !== gesture.lastDir;
      const need = reversing ? step * c.reverseFactor : step;
      if (Math.abs(d) < need) break;
      gesture.anchor += sign * need;
      gesture.lastDir = dir;
      enqueue(gesture, dir);
    }
  };

  const end = (s: PanSample) => {
    const gesture = g;
    endGesture();
    if (!gesture || gesture.dead || suspended || !gesture.axis || !gesture.lastDir || gesture.emitted + queue.length === 0) return;
    const p = gesture.policy;
    if (p.momentum <= 0) return;
    const v = gesture.axis === "x" ? s.vx / c.pointsPerWidth : s.vy / c.pointsPerHeight;
    if (Math.abs(v) < c.flingV || dirOf(gesture.axis, Math.sign(v)) !== gesture.lastDir) return;
    const extra = Math.min(p.momentum, Math.floor(1 + (Math.abs(v) - c.flingV) * c.flingK), p.maxSteps - gesture.count);
    if (extra <= 0) return;
    gesture.count += extra;
    momentumLeft = extra;
    momentumDir = gesture.lastDir;
    momentumWait = p.minIntervalMs * c.flingDecay;
    schedule();
  };

  return {
    pan(s) {
      if (s.phase === "begin") {
        begin();
        move(s);
      } else if (s.phase === "move") move(s);
      else {
        // The lift's position counts at plain speed: its velocity is for momentum, not for the last bit of travel.
        move({ ...s, vx: 0, vy: 0 });
        end(s);
      }
    },
    press(key) {
      const now = deps.now();
      const duplicate = ARROWS.has(key) && key === lastEmitDir && now - lastEmitAt <= c.dedupeMs;
      stopOutput();
      if (g) g.dead = true;
      lastPressAt = now;
      return duplicate;
    },
    suspend(on) {
      suspended = on;
      if (on) {
        stopOutput();
        if (g) g.dead = true;
      }
    },
    reset() {
      stopOutput();
      endGesture();
      current = null;
      lastEmitDir = null;
    },
  };
}
