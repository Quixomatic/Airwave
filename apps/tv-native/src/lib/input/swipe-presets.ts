import type { SwipePolicy } from "./touchpad";

/**
 * Starting swipe policies for the zones (see `useKeyLayer`'s `swipe` option). Distances are in touch-surface units (a full-width
 * swipe is 1); a layer picks the preset that matches what its direction keys do. Tuned on Apple TV hardware.
 */
export const SWIPE = {
  /** Short lists and menus (settings, pickers, the guide sidebar): one item per deliberate stroke, no momentum. */
  list: { stepDist: 0.18, minIntervalMs: 110, maxSteps: 10, momentum: 0 },
  /** The guide grid: rows glide (with momentum), programs step more carefully. */
  guide: {
    stepDist: 0.12,
    minIntervalMs: 70,
    maxSteps: 30,
    momentum: 12,
    horizontal: { stepDist: 0.18, minIntervalMs: 110, maxSteps: 12, momentum: 0 },
  },
  /** Channel surf: a horizontal strip of channels. */
  surf: { stepDist: 0.15, minIntervalMs: 90, maxSteps: 20, momentum: 8, axes: "horizontal" },
  /** The scrubber row: small steps, fast pacing (the scrub controller accelerates and debounces the seek). Vertical is row change. */
  scrub: {
    stepDist: 0.2,
    minIntervalMs: 120,
    maxSteps: 1,
    momentum: 0,
    horizontal: { stepDist: 0.08, minIntervalMs: 60, maxSteps: 40, momentum: 0 },
  },
  /** One deliberate move per stroke: the full-screen player (opens the panel or surf), the mini's two buttons, short screens. */
  single: { stepDist: 0.3, minIntervalMs: 200, maxSteps: 1, momentum: 0 },
} satisfies Record<string, SwipePolicy>;
