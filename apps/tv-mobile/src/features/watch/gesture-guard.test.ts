import { describe, expect, test } from "bun:test";

import { gestureMayAct, inSystemEdge, SYSTEM_EDGE } from "./gesture-guard";

describe("inSystemEdge", () => {
  const insets = { top: 0, bottom: 21 };
  test("a drag from the bottom edge (iOS Home) is the system's", () => {
    expect(inSystemEdge(390 - 5, 390, insets)).toBe(true);
    expect(inSystemEdge(390 - SYSTEM_EDGE + 1, 390, insets)).toBe(true);
  });
  test("a drag from the top edge (Control Center, notifications) is the system's", () => {
    expect(inSystemEdge(4, 390, insets)).toBe(true);
  });
  test("a drag on the video is the viewer's", () => {
    expect(inSystemEdge(200, 390, insets)).toBe(false);
    expect(inSystemEdge(390 - SYSTEM_EDGE - 1, 390, insets)).toBe(false);
  });
  test("a safe-area inset larger than the edge zone widens it", () => {
    expect(inSystemEdge(50, 844, { top: 59, bottom: 34 })).toBe(true);
    expect(inSystemEdge(844 - 40, 844, { top: 59, bottom: 50 })).toBe(true);
    expect(inSystemEdge(100, 844, { top: 59, bottom: 34 })).toBe(false);
  });
});

describe("gestureMayAct", () => {
  test("a drag that stayed in the foreground acts", () => expect(gestureMayAct(3, 3, true)).toBe(true));
  test("a drag the app left the foreground during doesn't", () => expect(gestureMayAct(3, 4, true)).toBe(false));
  test("a drag ending while the app isn't active doesn't", () => expect(gestureMayAct(3, 3, false)).toBe(false));
});
