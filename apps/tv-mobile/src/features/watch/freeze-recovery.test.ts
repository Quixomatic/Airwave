// Copied from apps/tv-native/src/features/watch/freeze-recovery.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { describe, expect, test } from "bun:test";

import { FREEZE_MS, type FreezeInput, type FreezeState, initialFreezeState, RECOVERED_MS, stepFreeze } from "./freeze-recovery";

/** Drive the state machine like the player's 500ms tick and collect the actions it takes. */
function run(
  start: FreezeState,
  ticks: Array<Partial<FreezeInput> & { now: number; lastProgressAt: number }>,
) {
  let state = start;
  const actions: string[] = [];
  for (const t of ticks) {
    const input: FreezeInput = {
      now: t.now,
      sinceProgressMs: t.now - t.lastProgressAt,
      paused: t.paused ?? false,
      buffering: t.buffering ?? false,
      started: t.started ?? true,
      busy: t.busy ?? false,
    };
    const r = stepFreeze(state, input);
    state = r.state;
    const a = [r.action.log && "log", r.action.reload && "reload", r.action.giveUp && "give-up"].filter(Boolean).join("+");
    if (a) actions.push(`${t.now}:${a}`);
  }
  return { state, actions };
}

/** Ticks every 500ms from `from` to `to` with a fixed last-progress time. */
const span = (from: number, to: number, lastProgressAt: number, extra: Partial<FreezeInput> = {}) => {
  const out: Array<Partial<FreezeInput> & { now: number; lastProgressAt: number }> = [];
  for (let now = from; now <= to; now += 500) out.push({ now, lastProgressAt, ...extra });
  return out;
};

describe("stepFreeze", () => {
  test("healthy playback does nothing", () => {
    const ticks = span(0, 60_000, 0).map((t) => ({ ...t, lastProgressAt: t.now - 250 }));
    expect(run(initialFreezeState(), ticks).actions).toEqual([]);
  });

  test("a freeze logs once and reloads, then retries once more, then gives up", () => {
    const { actions, state } = run(initialFreezeState(), span(0, 60_000, 0));
    expect(actions).toEqual([`${FREEZE_MS}:log+reload`, `${2 * FREEZE_MS}:reload`, `${3 * FREEZE_MS}:give-up`]);
    expect(state.gaveUp).toBe(true);
  });

  test("the budget comes back only after 30s of SUSTAINED progress (the frozen gap doesn't count)", () => {
    const frozen = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    expect(frozen.actions).toEqual([`${FREEZE_MS}:log+reload`]);
    // The reload stalls a while; progress resumes at t=23s and keeps flowing.
    const resumeAt = 23_000;
    const stalled = run(frozen.state, span(FREEZE_MS + 500, resumeAt - 500, FREEZE_MS));
    const flowing = (from: number, to: number) => span(from, to, 0).map((t) => ({ ...t, lastProgressAt: t.now - 250 }));
    const at42 = run(stalled.state, flowing(resumeAt, 42_000));
    expect(at42.state.attempts).toBe(1); // only 19s of healthy playback so far
    const at53 = run(at42.state, flowing(42_500, resumeAt + RECOVERED_MS));
    expect(at53.state).toEqual(initialFreezeState());
  });

  test("a progress gap during recovery restarts the healthy clock", () => {
    const frozen = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    const flowing = (from: number, to: number) => span(from, to, 0).map((t) => ({ ...t, lastProgressAt: t.now - 250 }));
    let s = run(frozen.state, flowing(13_000, 33_000)).state; // 20s healthy
    s = run(s, span(33_500, 37_000, 33_000)).state; // a 4s gap (not yet a freeze)
    s = run(s, flowing(37_500, 60_000)).state; // 22.5s healthy since the gap
    expect(s.attempts).toBe(1);
  });

  test("progress from the outgoing stream during a slow resolve doesn't shorten the new input's window", () => {
    const first = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    // The resolve is pending until t=26s; the outgoing stream emits progress at t=20s meanwhile.
    const busy = run(first.state, span(FREEZE_MS + 500, 26_000, 0, { busy: true }).map((t) => ({ ...t, lastProgressAt: t.now >= 20_000 ? 20_000 : 0 })));
    const after = run(busy.state, span(26_500, 60_000, 20_000));
    expect(after.actions[0]).toBe(`${26_000 + FREEZE_MS}:reload`);
  });

  test("a slow program change doesn't eat the next reload's window, nor count extra attempts", () => {
    const first = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    // The first reload's /media request is still pending until t=26s.
    const busy = run(first.state, span(FREEZE_MS + 500, 26_000, 0, { busy: true }));
    expect(busy.actions).toEqual([]);
    expect(busy.state.attempts).toBe(1);
    // Its input then gets a full window from when it settled before the second reload, and so on.
    const after = run(busy.state, span(26_500, 80_000, 0));
    expect(after.actions).toEqual([`${26_000 + FREEZE_MS}:reload`, `${26_000 + 2 * FREEZE_MS}:give-up`]);
  });

  test("a lone progress event after a reload (e.g. seeking onto a truncated file's end) doesn't reset the budget", () => {
    const first = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    // One progress event 1s after the reload, then nothing again.
    const lastProgressAt = FREEZE_MS + 1_000;
    const { actions } = run(first.state, span(FREEZE_MS + 500, FREEZE_MS + 60_000, lastProgressAt));
    expect(actions).toEqual([`${lastProgressAt + FREEZE_MS}:reload`, `${lastProgressAt + 2 * FREEZE_MS}:give-up`]);
  });

  test("paused or buffering (outside a recovery) never counts as frozen", () => {
    expect(run(initialFreezeState(), span(0, 60_000, 0, { paused: true })).actions).toEqual([]);
    expect(run(initialFreezeState(), span(0, 60_000, 0, { buffering: true })).actions).toEqual([]);
    expect(run(initialFreezeState(), span(0, 60_000, 0, { started: false })).actions).toEqual([]);
  });

  test("during a recovery, a reload stuck buffering still counts", () => {
    const first = run(initialFreezeState(), span(0, FREEZE_MS, 0));
    const { actions } = run(first.state, span(FREEZE_MS + 500, FREEZE_MS + 40_000, 0, { buffering: true, started: false }));
    expect(actions).toEqual([`${2 * FREEZE_MS}:reload`, `${3 * FREEZE_MS}:give-up`]);
  });

  test("after giving up, nothing happens until the state is reset (Play)", () => {
    const done = run(initialFreezeState(), span(0, 40_000, 0));
    expect(run(done.state, span(40_500, 120_000, 0)).actions).toEqual([]);
  });
});
