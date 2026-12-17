/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { cueCss, DEFAULT_SUBTITLE_STYLE, nextChoice, parseSubtitleStyle, SUBTITLE_SIZES } from "./subtitle-style";

describe("parseSubtitleStyle", () => {
  test("defaults to medium with an outline", () => {
    expect(parseSubtitleStyle(null)).toEqual({ size: "medium", background: "outline" });
    expect(parseSubtitleStyle("nope")).toEqual(DEFAULT_SUBTITLE_STYLE);
  });

  test("keeps known values and ignores mpv-only fields", () => {
    expect(parseSubtitleStyle(JSON.stringify({ size: "xlarge", background: "box", color: "yellow" }))).toEqual({ size: "xlarge", background: "box" });
    expect(parseSubtitleStyle(JSON.stringify({ size: "huge", background: "glow" }))).toEqual(DEFAULT_SUBTITLE_STYLE);
  });
});

describe("cueCss", () => {
  test("scales the browser's cue size", () => {
    expect(cueCss({ size: "medium", background: "outline" })).toContain("font-size: 100%");
    expect(cueCss({ size: "large", background: "outline" })).toContain("font-size: 125%");
    expect(cueCss({ size: "small", background: "outline" })).toContain("font-size: 80%");
  });

  test("backgrounds", () => {
    expect(cueCss({ size: "medium", background: "box" })).toContain("background-color: rgba(0, 0, 0, 0.75); text-shadow: none;");
    expect(cueCss({ size: "medium", background: "none" })).toContain("background-color: transparent; text-shadow: none;");
    const outline = cueCss({ size: "medium", background: "outline" });
    expect(outline).toContain("background-color: transparent;");
    expect(outline).toMatch(/text-shadow: 0 0 4px #000/);
  });

  test("targets the video's cues", () => {
    expect(cueCss(DEFAULT_SUBTITLE_STYLE).startsWith("video::cue {")).toBe(true);
  });
});

test("nextChoice wraps", () => {
  expect(nextChoice(SUBTITLE_SIZES, "xlarge")).toBe("small");
});
