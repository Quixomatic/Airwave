// Copied from apps/tv-native/src/lib/subtitle-style-core.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { describe, expect, test } from "bun:test";

import {
  DEFAULT_SUBTITLE_STYLE,
  mpvSubtitleProps,
  nextChoice,
  parseSubtitleStyle,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_SIZES,
  type SubtitleStyle,
} from "./subtitle-style-core";

const props = (s: Partial<SubtitleStyle>) => Object.fromEntries(mpvSubtitleProps({ ...DEFAULT_SUBTITLE_STYLE, ...s }));

describe("parseSubtitleStyle", () => {
  test("defaults: medium, white, outline, bottom, the file's ASS styling", () => {
    expect(parseSubtitleStyle(null)).toEqual({ size: "medium", color: "white", background: "outline", position: "bottom", assStyling: true });
    expect(parseSubtitleStyle("")).toEqual(DEFAULT_SUBTITLE_STYLE);
    expect(parseSubtitleStyle("{not json")).toEqual(DEFAULT_SUBTITLE_STYLE);
    expect(parseSubtitleStyle("42")).toEqual(DEFAULT_SUBTITLE_STYLE);
  });

  test("keeps known values and defaults unknown ones field by field", () => {
    const s = parseSubtitleStyle(JSON.stringify({ size: "large", color: "magenta", background: "box", position: "high", assStyling: "no" }));
    expect(s).toEqual({ size: "large", color: "white", background: "box", position: "high", assStyling: true });
    expect(parseSubtitleStyle(JSON.stringify({ assStyling: false })).assStyling).toBe(false);
  });

  test("round-trips", () => {
    const s: SubtitleStyle = { size: "xlarge", color: "yellow", background: "none", position: "raised", assStyling: false };
    expect(parseSubtitleStyle(JSON.stringify(s))).toEqual(s);
  });
});

describe("nextChoice", () => {
  test("steps forward and wraps", () => {
    expect(nextChoice(SUBTITLE_SIZES, "medium")).toBe("large");
    expect(nextChoice(SUBTITLE_SIZES, "xlarge")).toBe("small");
    expect(nextChoice(SUBTITLE_BACKGROUNDS, "box")).toBe("none");
  });
});

describe("mpvSubtitleProps", () => {
  test("the default style", () => {
    expect(props({})).toEqual({
      "sub-scale": "1",
      "sub-color": "#FFFFFFFF",
      "sub-border-style": "outline-and-shadow",
      "sub-border-size": "3",
      "sub-border-color": "#FF000000",
      "sub-back-color": "#80000000",
      "sub-shadow-offset": "1",
      "sub-pos": "100",
      "sub-ass-override": "scale",
    });
  });

  test("size, colour and position", () => {
    expect(props({ size: "small" })["sub-scale"]).toBe("0.8");
    expect(props({ size: "xlarge" })["sub-scale"]).toBe("1.5");
    expect(props({ color: "yellow" })["sub-color"]).toBe("#FFFFFF00");
    expect(props({ position: "raised" })["sub-pos"]).toBe("93");
    expect(props({ position: "high" })["sub-pos"]).toBe("86");
  });

  test("backgrounds reset every border property they share", () => {
    expect(props({ background: "none" })).toMatchObject({ "sub-border-style": "outline-and-shadow", "sub-border-size": "0", "sub-shadow-offset": "0" });
    expect(props({ background: "box" })).toMatchObject({ "sub-border-style": "background-box", "sub-back-color": "#C0000000", "sub-shadow-offset": "0" });
    for (const b of SUBTITLE_BACKGROUNDS) {
      const p = props({ background: b.value });
      for (const k of ["sub-border-style", "sub-border-size", "sub-shadow-offset"]) expect(p[k]).toBeDefined();
    }
  });

  test("ASS styling on keeps the file's look (size still applies); off forces this style", () => {
    expect(props({ assStyling: true })["sub-ass-override"]).toBe("scale");
    expect(props({ assStyling: false })["sub-ass-override"]).toBe("force");
  });

  test("only the appearance properties the native players accept (their allowlists match this set)", () => {
    const allowed = ["sub-scale", "sub-color", "sub-border-style", "sub-border-size", "sub-border-color", "sub-back-color", "sub-shadow-offset", "sub-pos", "sub-ass-override"];
    for (const b of SUBTITLE_BACKGROUNDS) for (const [k] of mpvSubtitleProps({ ...DEFAULT_SUBTITLE_STYLE, background: b.value })) expect(allowed).toContain(k);
  });
});
