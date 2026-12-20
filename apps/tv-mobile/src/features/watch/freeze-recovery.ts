// Copied from apps/tv-native/src/features/watch/freeze-recovery.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
/**
 * Mid-program freeze recovery for the channel player (GitHub #106). Pure, so it's unit-testable: the player's
 * tick feeds it the liveness signals every 500ms and acts on the returned action.
 *
 * A "freeze" is no mpv progress event for `freezeMs` while we're meant to be playing. The first one is logged
 * (the #31 `stalled` PlaybackLog row) and the stream is reopened at the current position; further attempts
 * follow while progress stays absent, each getting a full `freezeMs` after its program change has settled, up to `maxAttempts` — then the player gives up into its retryable "Press Play to retry"
 * state. The budget is restored only after `recoveredMs` of SUSTAINED progress (no gap over `healthyGapMs`),
 * so a lone progress event — e.g. a reopen landing on a truncated file's end — can't buy more retries.
 */

export const FREEZE_MS = 12_000;
export const MAX_FREEZE_RELOADS = 2;
export const RECOVERED_MS = 30_000;
/** Progress events arrive many times a second while playing; a longer gap means playback isn't flowing. */
export const HEALTHY_GAP_MS = 2_000;

export type FreezeState = {
  /** A `stalled` row was already posted for this freeze episode. */
  logged: boolean;
  /** Reloads issued in this episode. */
  attempts: number;
  /** Date.now() of the last reload (0 = none). */
  lastAttemptAt: number;
  /** Date.now() since which progress has been flowing without a gap (0 = not currently flowing). */
  healthySince: number;
  /** Gave up this episode (waiting for the user to press Play). */
  gaveUp: boolean;
};

export const initialFreezeState = (): FreezeState => ({
  logged: false,
  attempts: 0,
  lastAttemptAt: 0,
  healthySince: 0,
  gaveUp: false,
});

export type FreezeInput = {
  now: number;
  /** ms since the last mpv progress event. */
  sinceProgressMs: number;
  paused: boolean;
  buffering: boolean;
  /** The current load produced its first progress and anchored its baseline. */
  started: boolean;
  /** A program change (e.g. the previous reload's /media request) is still in flight — a reload issued now
   *  would be rejected, so it isn't attempted (or counted) until that settles. */
  busy?: boolean;
};

/** `log`: post the stalled row; `reload`: reopen the stream at the current position; `giveUp`: stop retrying
 *  and show the retryable stopped state. `log` and `reload` can both be set. */
export type FreezeAction = { log: boolean; reload: boolean; giveUp: boolean };

const NONE: FreezeAction = { log: false, reload: false, giveUp: false };

export function stepFreeze(
  state: FreezeState,
  input: FreezeInput,
  opts: { freezeMs?: number; maxAttempts?: number; recoveredMs?: number; healthyGapMs?: number } = {},
): { state: FreezeState; action: FreezeAction } {
  const freezeMs = opts.freezeMs ?? FREEZE_MS;
  const maxAttempts = opts.maxAttempts ?? MAX_FREEZE_RELOADS;
  const recoveredMs = opts.recoveredMs ?? RECOVERED_MS;
  const healthyGapMs = opts.healthyGapMs ?? HEALTHY_GAP_MS;

  if (input.paused || state.gaveUp) return { state, action: NONE };

  const recovering = state.attempts > 0;
  // Outside a recovery, only a started, non-buffering stream can be "frozen" (the #31 rule). During one, a
  // reload that never starts or sits buffering counts too — otherwise a dead stream would spin forever.
  const watching = recovering || (input.started && !input.buffering);
  if (!watching) return { state, action: NONE };

  // While the previous reload's program change is still resolving, its new input hasn't had a chance to play
  // (any progress now is the OUTGOING stream's): wait, and restart its window from when it settles so each
  // reload gets a full `freezeMs`.
  if (input.busy) return { state: recovering ? { ...state, lastAttemptAt: input.now, healthySince: 0 } : state, action: NONE };

  if (input.sinceProgressMs < freezeMs) {
    if (!recovering) return { state: state.logged ? { ...state, logged: false } : state, action: NONE };
    // Recovering: restore the budget only after sustained progress.
    if (input.sinceProgressMs >= healthyGapMs) {
      return { state: state.healthySince ? { ...state, healthySince: 0 } : state, action: NONE };
    }
    const healthySince = state.healthySince || input.now;
    if (input.now - healthySince >= recoveredMs) return { state: initialFreezeState(), action: NONE };
    return { state: healthySince === state.healthySince ? state : { ...state, healthySince }, action: NONE };
  }

  // Frozen: give each reload a full window before the next.
  if (recovering && input.now - state.lastAttemptAt < freezeMs) return { state, action: NONE };

  if (state.attempts >= maxAttempts) {
    return { state: { ...state, gaveUp: true }, action: { log: false, reload: false, giveUp: true } };
  }
  return {
    state: { logged: true, attempts: state.attempts + 1, lastAttemptAt: input.now, healthySince: 0, gaveUp: false },
    action: { log: !state.logged, reload: true, giveUp: false },
  };
}
