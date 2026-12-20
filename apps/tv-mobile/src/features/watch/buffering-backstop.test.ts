import { describe, expect, test } from "bun:test";

import { type BufferingBackstopInput, initialBufferingBackstop, MAX_STEP_S, stepBufferingBackstop } from "./buffering-backstop";

/** Drive the backstop like the player's 500ms tick; returns the tick indexes where it cleared the flag. */
function run(ticks: Array<Partial<BufferingBackstopInput> & { pos: number }>) {
  let state = initialBufferingBackstop();
  const cleared: number[] = [];
  ticks.forEach((t, i) => {
    const r = stepBufferingBackstop(state, { buffering: true, paused: false, busy: false, started: true, transitions: 0, ...t });
    state = r.state;
    if (r.clear) cleared.push(i);
  });
  return cleared;
}

describe("buffering backstop", () => {
  test("clears a stuck flag once the position advances for two ticks while playing", () => {
    expect(run([{ pos: 100 }, { pos: 100.5 }, { pos: 101 }])).toEqual([2]);
  });

  test("never clears while the position is still (mpv really is buffering)", () => {
    expect(run([{ pos: 100 }, { pos: 100 }, { pos: 100 }, { pos: 100 }])).toEqual([]);
  });

  test("a stall in between restarts the count", () => {
    expect(run([{ pos: 100 }, { pos: 100.5 }, { pos: 100.5 }, { pos: 101 }, { pos: 101.5 }])).toEqual([4]);
  });

  test("a seek-sized jump isn't playback", () => {
    expect(run([{ pos: 100 }, { pos: 100 + MAX_STEP_S + 1 }, { pos: 500 }, { pos: 500.5 }])).toEqual([]);
  });

  test("a backwards step isn't playback", () => {
    expect(run([{ pos: 100 }, { pos: 99 }, { pos: 98 }])).toEqual([]);
  });

  test("doesn't act while paused, mid-transition or before the load started", () => {
    expect(run([{ pos: 100, paused: true }, { pos: 100.5, paused: true }, { pos: 101, paused: true }])).toEqual([]);
    expect(run([{ pos: 100, busy: true }, { pos: 100.5, busy: true }, { pos: 101, busy: true }])).toEqual([]);
    expect(run([{ pos: 100, started: false }, { pos: 100.5, started: false }, { pos: 101, started: false }])).toEqual([]);
  });

  test("counts from the first sample after a transition settles, not across it", () => {
    expect(run([{ pos: 10, busy: true }, { pos: 10.5 }, { pos: 11 }, { pos: 11.5 }])).toEqual([3]);
    expect(run([{ pos: 10, busy: true }, { pos: 10.5 }, { pos: 11 }])).toEqual([]);
  });

  test("progress from before a fresh stall doesn't clear it", () => {
    expect(run([{ pos: 100, buffering: false }, { pos: 100.5, buffering: false }, { pos: 101, buffering: false }, { pos: 101.2 }])).toEqual([]);
    expect(run([{ pos: 100, buffering: false }, { pos: 100.5, buffering: false }, { pos: 101 }, { pos: 101 }, { pos: 101 }])).toEqual([]);
  });

  test("a stale flag clears once playback is seen advancing after it was set", () => {
    expect(run([{ pos: 100, buffering: false }, { pos: 100.5, buffering: false }, { pos: 101 }, { pos: 101.5 }, { pos: 102 }])).toEqual([4]);
  });

  test("progress spanning separate buffering episodes doesn't clear the latest stall", () => {
    // mpv went false -> (played) -> true between each pair of ticks: each tick sees a new episode.
    expect(run([{ pos: 100, transitions: 1 }, { pos: 100.5, transitions: 3 }, { pos: 101, transitions: 5 }, { pos: 101, transitions: 5 }])).toEqual([]);
  });

  test("a stale flag still clears during uninterrupted progress after the last transition", () => {
    expect(run([{ pos: 100, transitions: 1 }, { pos: 100.5, transitions: 3 }, { pos: 101, transitions: 3 }, { pos: 101.5, transitions: 3 }])).toEqual([3]);
  });

  test("no clear signal when the flag isn't set", () => {
    expect(run([{ pos: 100, buffering: false }, { pos: 100.5, buffering: false }, { pos: 101, buffering: false }])).toEqual([]);
  });
});
