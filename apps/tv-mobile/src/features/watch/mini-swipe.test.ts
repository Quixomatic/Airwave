import { describe, expect, test } from "bun:test";

import { liftFor, shouldClose, stepFor, swipeAxis } from "./mini-swipe";

describe("swipeAxis", () => {
  test("inside the slop it hasn't picked an axis", () => expect(swipeAxis(5, -8)).toBeNull());
  test("mostly vertical is y, mostly sideways is x", () => {
    expect(swipeAxis(6, -20)).toBe("y");
    expect(swipeAxis(-30, 10)).toBe("x");
  });
});

describe("liftFor", () => {
  test("follows the finger upward", () => expect(liftFor(-140)).toBe(-140));
  test("barely moves when pulled down", () => {
    expect(liftFor(20)).toBeCloseTo(3);
    expect(liftFor(400)).toBe(10);
  });
});

describe("shouldClose", () => {
  const h = 220;
  test("past the threshold it closes", () => expect(shouldClose(-80, 0, h)).toBe(true));
  test("short of it, it springs back", () => expect(shouldClose(-60, -0.2, h)).toBe(false));
  test("a quick flick closes from a short lift", () => expect(shouldClose(-40, -1.1, h)).toBe(true));
  test("a flick that barely moved doesn't", () => expect(shouldClose(-10, -1.5, h)).toBe(false));
  test("a flick back down after lifting springs back", () => expect(shouldClose(-60, 0.9, h)).toBe(false));
  test("downward never closes", () => expect(shouldClose(120, -2, h)).toBe(false));
});

describe("stepFor", () => {
  test("swipe left is the next channel, right the previous", () => {
    expect(stepFor(-80, 0)).toBe(1);
    expect(stepFor(80, 0)).toBe(-1);
  });
  test("a short drag does nothing", () => expect(stepFor(-40, -0.1)).toBeNull());
  test("a short flick the same way changes channel", () => expect(stepFor(-40, -0.9)).toBe(1));
  test("a flick back against the drag doesn't", () => expect(stepFor(-40, 0.9)).toBeNull());
});
