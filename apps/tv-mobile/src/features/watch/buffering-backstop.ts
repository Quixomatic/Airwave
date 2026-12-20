/**
 * Backstop for the player's buffering spinner (tv-mobile only). Pure, so it's unit-testable: the player's 500ms tick
 * feeds it mpv's position and acts on `clear`.
 *
 * The spinner shows while `status.buffering` is set, and that flag is cleared only by mpv events (onLoad / onFirstFrame /
 * a paused-for-cache transition). If one of those never arrives, the spinner would sit over a stream that plays fine.
 * mpv's clock can't advance while it's paused for cache, so a few consecutive ticks of steady forward progress while
 * playing prove it isn't buffering: clear the flag.
 */

/** Consecutive advancing ticks (~500ms each) before the flag is cleared. */
export const ADVANCING_TICKS = 2;
/** Largest forward step per tick counted as playback rather than a seek (or a stale event from another position). */
export const MAX_STEP_S = 3;

export type BufferingBackstopState = {
  /** mpv position at the previous tick (null = no sample yet). */
  lastPos: number | null;
  /** Consecutive ticks the position moved forward by a plausible playback step. */
  advancing: number;
  /** `transitions` at the previous tick. */
  transitions: number;
};

export const initialBufferingBackstop = (): BufferingBackstopState => ({ lastPos: null, advancing: 0, transitions: 0 });

export type BufferingBackstopInput = {
  /** mpv time-pos (seconds). */
  pos: number;
  /** The spinner's buffering flag is currently set. */
  buffering: boolean;
  paused: boolean;
  /** A program change is in flight (its /media request or load): progress may still be the outgoing stream's. */
  busy: boolean;
  /** The current load anchored its baseline and produced progress, so progress belongs to it. */
  started: boolean;
  /** Count of mpv buffering transitions so far: one between ticks starts a new episode, so earlier samples don't count. */
  transitions: number;
};

export function stepBufferingBackstop(
  state: BufferingBackstopState,
  input: BufferingBackstopInput,
): { state: BufferingBackstopState; clear: boolean } {
  // Only progress observed WHILE the flag is set, and while nothing else is in the way, counts: the count restarts from
  // a fresh sample, so history from before a fresh stall (or from an outgoing load) can't clear it.
  const reset = { state: { lastPos: null, advancing: 0, transitions: input.transitions }, clear: false };
  if (!input.buffering || input.paused || input.busy || !input.started) return reset;
  if (input.transitions !== state.transitions) return { ...reset, state: { ...reset.state, lastPos: input.pos } };
  const step = state.lastPos == null ? 0 : input.pos - state.lastPos;
  const advancing = step > 0 && step <= MAX_STEP_S ? state.advancing + 1 : 0;
  const clear = input.buffering && advancing >= ADVANCING_TICKS;
  return { state: { lastPos: input.pos, advancing: clear ? 0 : advancing, transitions: input.transitions }, clear };
}
