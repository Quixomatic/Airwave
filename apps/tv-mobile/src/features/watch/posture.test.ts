import { describe, expect, test } from "bun:test";

import { postureFromGravity, releasesButtonLock } from "./posture";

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

describe("releasesButtonLock", () => {
  test("held the way the button turned the screen: back to the sensor", () => expect(releasesButtonLock("landscape", "landscape", true)).toBe(true));
  test("not yet turned, or can't tell", () => {
    expect(releasesButtonLock("landscape", "portrait", true)).toBe(false);
    expect(releasesButtonLock("landscape", null, true)).toBe(false);
  });
  test("system rotation lock on: the button's lock stays", () => {
    expect(releasesButtonLock("landscape", "landscape", false)).toBe(false);
    expect(releasesButtonLock("portrait", "portrait", false)).toBe(false);
  });
  test("no button lock", () => expect(releasesButtonLock(null, "landscape", true)).toBe(false));
});
