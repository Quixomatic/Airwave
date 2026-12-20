// Copied from apps/tv-native/src/lib/fetch-timeout.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
/** Thrown when a request doesn't finish (headers AND body) within its time budget. */
export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Request timed out after ${Math.round(ms / 1000)}s`);
    this.name = "TimeoutError";
  }
}

/**
 * Run `run(signal)` — a fetch plus reading its body — and abort it if it hasn't settled within `ms`. A
 * caller-supplied signal still aborts it too. The abort becomes a `TimeoutError`, so a hung server can't leave
 * a caller (e.g. the player's program change) waiting forever.
 */
export async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal | null): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, ms);
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener("abort", onOuterAbort);
  }
  try {
    return await run(ctrl.signal);
  } catch (err) {
    if (timedOut) throw new TimeoutError(ms);
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onOuterAbort);
  }
}
