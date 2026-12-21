import { describe, expect, test } from "bun:test";

import appJson from "../../app.json";
import { markHeight, markStartOffset, SPLASH_MARK_DP } from "./boot-splash-scale";

const splashPlugin = appJson.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-splash-screen") as
  | [string, { imageWidth: number; image: string; backgroundColor: string }]
  | undefined;

describe("native splash hand-off", () => {
  test("app.json configures expo-splash-screen", () => {
    expect(splashPlugin).toBeDefined();
  });

  test("the native splash draws the mark at the animated splash's first-frame width", () => {
    expect(splashPlugin?.[1].imageWidth).toBe(SPLASH_MARK_DP);
  });

  test("the native splash uses the same artwork and background as the animated splash", () => {
    expect(splashPlugin?.[1].image).toBe("./assets/logo.png");
    expect(splashPlugin?.[1].backgroundColor).toBe(appJson.expo.backgroundColor);
  });

  test("the mark fits Android 12+'s 192dp icon circle", () => {
    expect(Math.hypot(SPLASH_MARK_DP, markHeight(SPLASH_MARK_DP))).toBeLessThan(192);
  });
});

describe("markStartOffset", () => {
  test("puts the mark's centre on the lockup's centre", () => {
    const lockup = 270;
    const offset = markStartOffset(lockup, SPLASH_MARK_DP);
    expect(SPLASH_MARK_DP / 2 + offset).toBe(lockup / 2);
  });

  test("is zero before the lockup has been measured", () => {
    expect(markStartOffset(0, SPLASH_MARK_DP)).toBe(0);
  });
});
