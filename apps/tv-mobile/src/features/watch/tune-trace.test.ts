import { describe, expect, test } from "bun:test";

import { describeTune, TuneTrace } from "./tune-trace";

const time = (at: number) => `t${at}`;

describe("TuneTrace", () => {
  test("keeps the newest entries first, up to its limit", () => {
    const t = new TuneTrace(2);
    t.record({ at: 1, source: "pick", channel: "1" });
    t.record({ at: 2, source: "full-swipe", channel: "2" });
    t.record({ at: 3, source: "remote-next", channel: "3" });
    expect(t.recent().map((e) => e.at)).toEqual([3, 2]);
  });
});

describe("describeTune", () => {
  test("names the source and the channel it landed on", () => {
    expect(describeTune({ at: 5, source: "remote-next", channel: "2" }, time)).toBe("t5 · Media control: next → 2");
  });
  test("a refused change says why", () => {
    expect(describeTune({ at: 6, source: "remote-previous", channel: null, ignored: "paused" }, time)).toBe("t6 · Media control: previous (ignored: paused)");
  });
});
