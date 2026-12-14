/**
 * Mid-program freeze recovery for the channel player (GitHub #106). Pure, so it's unit-testable: the player's
 * tick feeds it the liveness signals every 500ms and acts on the returned action.
 *
 * A "freeze" is no mpv progress event for `freezeMs` while we're meant to be playing. The first one is logged
 * (the #31 `stalled` PlaybackLog row) and the stream is re-established at the current position; further
 * attempts follow every `freezeMs` while progress stays absent, up to `maxAttempts`, after which the player
 * gives up into its retryable "Press Play to retry" state. The budget resets only after playback has stayed
 * healthy for `recoveredMs` past the last attempt — a lone progress event (e.g. a seek landing on a truncated
 * file's end) doesn't count, so a permanently-broken stream can't loop.
 */

export const FREEZE_MS = 12_000;
export const MAX_FREEZE_RELOADS = 2;
export const RECOVERED_MS = 30_000;

export type FreezeState = {
  /** A `stalled` row was already posted for this freeze episode. */
  logged: boolean;
  /** Reloads issued in this episode. */
  attempts: number;
  /** Date.now() of the last reload (0 = none). */
  lastAttemptAt: number;
  /** Gave up this episode (waiting for the user to press Play). */
  gaveUp: boolean;
};

export const initialFreezeState = (): FreezeState => ({ logged: false, attempts: 0, lastAttemptAt: 0, gaveUp: false });

export type FreezeInput = {
  now: number;
  /** ms since the last mpv progress event. */
  sinceProgressMs: number;
  paused: boolean;
  buffering: boolean;
  /** The current load produced its first progress and anchored its baseline. */
  started: boolean;
};

/** `log`: post the stalled row; `reload`: re-establish the stream at the current position; `give-up`: stop
 *  retrying and show the retryable stopped state. `log` and `reload` can both be set. */
export type FreezeAction = { log: boolean; reload: boolean; giveUp: boolean };

const NONE: FreezeAction = { log: false, reload: false, giveUp: false };

export function stepFreeze(
  state: FreezeState,
  input: FreezeInput,
  opts: { freezeMs?: number; maxAttempts?: number; recoveredMs?: number } = {},
): { state: FreezeState; action: FreezeAction } {
  const freezeMs = opts.freezeMs ?? FREEZE_MS;
  const maxAttempts = opts.maxAttempts ?? MAX_FREEZE_RELOADS;
  const recoveredMs = opts.recoveredMs ?? RECOVERED_MS;

  if (input.paused || state.gaveUp) return { state, action: NONE };

  const recovering = state.attempts > 0;
  // Outside a recovery, only a started, non-buffering stream can be "frozen" (the #31 rule). During one, a
  // reload that never starts or sits buffering counts too — otherwise a dead stream would spin forever.
  const watching = recovering || (input.started && !input.buffering);
  if (!watching) return { state, action: NONE };

  const frozen = input.sinceProgressMs >= freezeMs;
  if (!frozen) {
    if (recovering && input.now - state.lastAttemptAt >= recoveredMs) return { state: initialFreezeState(), action: NONE };
    if (!recovering && state.logged) return { state: { ...state, logged: false }, action: NONE };
    return { state, action: NONE };
  }

  // Give a reload a full window to show progress before trying again.
  if (recovering && input.now - state.lastAttemptAt < freezeMs) return { state, action: NONE };

  if (state.attempts >= maxAttempts) {
    return { state: { ...state, gaveUp: true }, action: { log: false, reload: false, giveUp: true } };
  }
  return {
    state: { logged: true, attempts: state.attempts + 1, lastAttemptAt: input.now, gaveUp: false },
    action: { log: !state.logged, reload: true, giveUp: false },
  };
}
