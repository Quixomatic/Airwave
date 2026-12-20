import { describe, expect, test } from "bun:test";

import { postureFromGravity } from "./posture";

describe("postureFromGravity", () => {
  test("upright is portrait", () => expect(postureFromGravity({ x: 0.3, y: -9.6 })).toBe("portrait"));
  test("on its side is landscape, either way round", () => {
    expect(postureFromGravity({ x: 9.7, y: 0.4 })).toBe("landscape");
    expect(postureFromGravity({ x: -9.7, y: -0.4 })).toBe("landscape");
  });
  test("flat or diagonal can't be told", () => {
    expect(postureFromGravity({ x: 0.2, y: 0.1 })).toBeNull();
    expect(postureFromGravity({ x: 6, y: 5.5 })).toBeNull();
  });
  test("no reading", () => expect(postureFromGravity(undefined)).toBeNull());
});
