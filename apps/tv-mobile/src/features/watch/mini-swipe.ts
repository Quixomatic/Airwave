/**
 * The docked player's swipe rules, kept pure so they can be tested. A drag locks to one axis once it passes the slop,
 * so a swipe up never also changes channel and a sideways swipe never lifts the player.
 */
export type SwipeAxis = "x" | "y";

/** How far a finger moves before the drag picks an axis. */
export const SWIPE_SLOP = 12;
/** Lifted past this share of the player's height, a release closes it. */
export const CLOSE_FRACTION = 0.35;
/** A flick upward faster than this (px/ms) closes it from a shorter lift. */
export const CLOSE_VELOCITY = 0.6;
/** A flick still has to lift the player this far, so a tap that drifts can't close it. */
export const CLOSE_MIN_LIFT = 24;
/** A sideways swipe changes channel past this distance, or past half of it when flicked. */
export const STEP_DISTANCE = 60;
export const STEP_VELOCITY = 0.5;

/** The axis a drag commits to, or null while it's still inside the slop. */
export function swipeAxis(dx: number, dy: number, slop = SWIPE_SLOP): SwipeAxis | null {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

/** The player's offset while dragging up: it follows the finger upward and resists a pull downward. */
export function liftFor(dy: number): number {
  return dy < 0 ? dy : Math.min(dy * 0.15, 10);
}

/** Whether releasing a vertical drag closes the player (otherwise it springs back). */
export function shouldClose(dy: number, vy: number, height: number): boolean {
  if (dy >= 0) return false;
  if (-dy > Math.max(height, 1) * CLOSE_FRACTION) return true;
  return vy < -CLOSE_VELOCITY && -dy > CLOSE_MIN_LIFT;
}

/** The channel step a released sideways drag asks for: swipe left for the next channel, right for the previous. */
export function stepFor(dx: number, vx: number): 1 | -1 | null {
  const far = Math.abs(dx) > STEP_DISTANCE;
  const flick = Math.abs(dx) > STEP_DISTANCE / 2 && Math.abs(vx) > STEP_VELOCITY && Math.sign(vx) === Math.sign(dx);
  if (!far && !flick) return null;
  return dx < 0 ? 1 : -1;
}
