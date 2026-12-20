import { describe, expect, test } from "bun:test";

import { pressRestart, restartTarget } from "./restart";

describe("restartTarget", () => {
  test("a program restarts from its start", () => expect(restartTarget({ kind: "PROGRAM", startS: 1_000 }, 1_900)).toBe(1_000));
  test("a bumper goes live", () => expect(restartTarget({ kind: "BUMPER", startS: 1_800 }, 1_900)).toBe(1_900));
  test("nothing playing does nothing", () => expect(restartTarget(null, 1_900)).toBeNull());
});

describe("pressRestart", () => {
  test("drops the pending scrub before restarting", () => {
    const calls: string[] = [];
    pressRestart({ cancel: () => calls.push("cancel") }, { restart: () => calls.push("restart") });
    expect(calls).toEqual(["cancel", "restart"]);
  });
  test("restarts without a scrubber mounted", () => {
    const calls: string[] = [];
    pressRestart(null, { restart: () => calls.push("restart") });
    expect(calls).toEqual(["restart"]);
  });
});
