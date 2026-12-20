import { describe, expect, test } from "bun:test";

import { startingQuality } from "./cellular-quality-core";

describe("startingQuality", () => {
  test("Wi-Fi always starts at original", () => {
    expect(startingQuality("4mbps-720p", false)).toBe("original");
  });
  test("cellular starts at the chosen preset", () => {
    expect(startingQuality("4mbps-720p", true)).toBe("4mbps-720p");
  });
  test("an unset preset falls back to original", () => {
    expect(startingQuality("", true)).toBe("original");
  });
});
