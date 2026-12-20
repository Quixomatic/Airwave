// Copied from apps/tv-native/src/lib/fetch-timeout.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { describe, expect, test } from "bun:test";

import { TimeoutError, withTimeout } from "./fetch-timeout";

/** A fake fetch that never answers until aborted (like a hung server). */
const hang = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));

describe("withTimeout", () => {
  test("returns the result when it settles in time", async () => {
    expect(await withTimeout(1_000, async () => 42)).toBe(42);
  });

  test("a hung request fails with TimeoutError after the budget", async () => {
    const started = Date.now();
    await expect(withTimeout(50, hang)).rejects.toBeInstanceOf(TimeoutError);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("other failures pass through unchanged", async () => {
    await expect(
      withTimeout(1_000, async () => {
        throw new Error("Request failed (500)");
      }),
    ).rejects.toThrow("Request failed (500)");
  });

  test("an outer abort still cancels, and isn't reported as a timeout", async () => {
    const outer = new AbortController();
    const p = withTimeout(10_000, hang, outer.signal);
    outer.abort();
    const err = await p.catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(TimeoutError);
  });
});
