/**
 * Remote input trace: a passive recorder of the raw react-native-tvos remote events, used to measure the Siri Remote touch
 * surface on real hardware (how many points a full-width swipe covers, how far a resting thumb drifts, how fast a flick is, and
 * whether a clickpad edge click also produces a swipe). It never changes what the dispatcher does with an event: the TV input
 * source hands every event here first, and while nothing is recording that is a single boolean check.
 */
export type TraceEvent = {
  /** Milliseconds, on the clock passed to `recordTraceEvent` (arrival time in JS). */
  t: number;
  type: string;
  action?: number;
  state?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
};

/** The raw shape `useTVEventHandler` delivers (pan events carry a body with translation and velocity). */
export type RawTVEvent = {
  eventType: string;
  eventKeyAction?: number;
  body?: { state?: string; x?: number; y?: number; velocityX?: number; velocityY?: number };
};

const MAX_EVENTS = 4000;

let recording = false;
let events: TraceEvent[] = [];
const listeners = new Set<() => void>();

export function startTrace(): void {
  events = [];
  recording = true;
  notify();
}

export function stopTrace(): void {
  recording = false;
  notify();
}

export function isTracing(): boolean {
  return recording;
}

export function getTrace(): TraceEvent[] {
  return events;
}

export function subscribeTrace(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

function notify() {
  for (const l of [...listeners]) l();
}

/** Called by the TV input source with every raw event. No-op unless a trace is recording. */
export function recordTraceEvent(e: RawTVEvent, now: number): void {
  if (!recording) return;
  const b = e.body;
  const ev: TraceEvent = { t: now, type: e.eventType };
  if (e.eventKeyAction !== undefined) ev.action = e.eventKeyAction;
  if (b) {
    if (b.state !== undefined) ev.state = b.state;
    if (b.x !== undefined) ev.x = b.x;
    if (b.y !== undefined) ev.y = b.y;
    if (b.velocityX !== undefined) ev.vx = b.velocityX;
    if (b.velocityY !== undefined) ev.vy = b.velocityY;
  }
  events = events.length >= MAX_EVENTS ? [...events.slice(1), ev] : [...events, ev];
  notify();
}

/** One touch on the surface, from pan Began to Ended (or to a gap with no pan events, since a cancelled pan sends nothing). */
export type PanGesture = {
  start: number;
  durationMs: number;
  /** Translation at the last event, in root-view points. */
  endX: number;
  endY: number;
  maxAbsX: number;
  maxAbsY: number;
  /** Largest distance from the touch-down point reached at any time. */
  maxDist: number;
  peakAbsVx: number;
  peakAbsVy: number;
  events: number;
  /** True when the gesture closed on an Ended event (false: it was cancelled, or the trace stopped first). */
  ended: boolean;
};

/** Group the pan events of a trace into gestures, by touch: Began opens one (closing a previous one that never sent Ended, i.e. was
 *  cancelled) and Ended closes it. A thumb pausing on the surface stays one gesture however long it rests. */
export function panGestures(trace: TraceEvent[]): PanGesture[] {
  const out: PanGesture[] = [];
  let cur: PanGesture | null = null;
  const close = (ended: boolean) => {
    if (cur) {
      cur.ended = ended;
      out.push(cur);
    }
    cur = null;
  };
  for (const e of trace) {
    if (e.type !== "pan") continue;
    if (cur && e.state === "Began") close(false);
    if (!cur) cur = { start: e.t, durationMs: 0, endX: 0, endY: 0, maxAbsX: 0, maxAbsY: 0, maxDist: 0, peakAbsVx: 0, peakAbsVy: 0, events: 0, ended: false };
    const g: PanGesture = cur;
    const x = e.x ?? 0;
    const y = e.y ?? 0;
    g.events += 1;
    g.durationMs = e.t - g.start;
    g.endX = x;
    g.endY = y;
    g.maxAbsX = Math.max(g.maxAbsX, Math.abs(x));
    g.maxAbsY = Math.max(g.maxAbsY, Math.abs(y));
    g.maxDist = Math.max(g.maxDist, Math.hypot(x, y));
    g.peakAbsVx = Math.max(g.peakAbsVx, Math.abs(e.vx ?? 0));
    g.peakAbsVy = Math.max(g.peakAbsVy, Math.abs(e.vy ?? 0));
    if (e.state === "Ended") close(true);
  }
  close(false);
  return out;
}

const ARROWS = ["up", "down", "left", "right"] as const;
type Arrow = (typeof ARROWS)[number];
const SWIPE_OF: Record<Arrow, string> = { up: "swipeUp", down: "swipeDown", left: "swipeLeft", right: "swipeRight" };

/** A clickpad arrow press. A tap recognizer reports its completed press, so the press-start (action 0) of a pair is skipped. */
function isArrowPress(e: TraceEvent): e is TraceEvent & { type: Arrow } {
  return (ARROWS as readonly string[]).includes(e.type) && e.action !== 0;
}

export type DoubleReport = {
  presses: number;
  swipes: number;
  /** Arrow presses with a swipe event in the same direction within the window: one intent, two moves. */
  doubled: number;
  /** For each doubled press: swipe time minus press time, in ms (negative: the swipe came first). */
  offsetsMs: number[];
};

/** How often an edge click also produced a same-direction swipe event within `windowMs`. */
export function edgeClickDoubles(trace: TraceEvent[], windowMs = 400): DoubleReport {
  const swipes = trace.filter((e) => e.type.startsWith("swipe"));
  const used = new Set<TraceEvent>();
  const offsetsMs: number[] = [];
  let presses = 0;
  for (const p of trace) {
    if (!isArrowPress(p)) continue;
    presses += 1;
    let best: TraceEvent | null = null;
    for (const s of swipes) {
      if (used.has(s) || s.type !== SWIPE_OF[p.type] || Math.abs(s.t - p.t) > windowMs) continue;
      if (!best || Math.abs(s.t - p.t) < Math.abs(best.t - p.t)) best = s;
    }
    if (best) {
      used.add(best);
      offsetsMs.push(Math.round(best.t - p.t));
    }
  }
  return { presses, swipes: swipes.length, doubled: offsetsMs.length, offsetsMs };
}

/** Median of a list (0 for an empty one). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Mean interval between consecutive pan Changed events, in ms (the delivery rate the stepper will see in JS). */
export function panIntervalMs(trace: TraceEvent[]): number {
  const ts = trace.filter((e) => e.type === "pan" && e.state === "Changed").map((e) => e.t);
  const gaps: number[] = [];
  for (let i = 1; i < ts.length; i++) {
    const d = ts[i]! - ts[i - 1]!;
    if (d < 100) gaps.push(d);
  }
  return gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
}
