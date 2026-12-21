import { describe, expect, test } from "bun:test";

import { parseRunName } from "./run-name";

describe("parseRunName", () => {
  test("store-builds with targets and submit", () => {
    expect(parseRunName("store-builds: android_tv ipad apple_tv  @ 766e66175e3ed8175bce5f08b93d5140cfbe4572 (submit: yes)")).toEqual({
      targets: ["android_tv", "ipad", "apple_tv"],
      submit: true,
      sourceRunId: null,
    });
  });

  test("store-builds all, build only", () => {
    const parsed = parseRunName("store-builds: all @ 766e661 (submit: no)");
    expect(parsed.targets).toHaveLength(6);
    expect(parsed.submit).toBe(false);
  });

  test("submit-store-build", () => {
    expect(parseRunName("submit-store-build: apple_tv from run 50716997085 @ 766e661")).toEqual({
      targets: ["apple_tv"],
      submit: true,
      sourceRunId: 50716997085,
    });
  });

  test("older runs without a run-name", () => {
    expect(parseRunName("ci(spike): upload tvOS 44 with altool from the runner")).toEqual({ targets: [], submit: null, sourceRunId: null });
  });
});
