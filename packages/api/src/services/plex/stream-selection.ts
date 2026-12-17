/**
 * Plex's per-part stream selection (PUT /library/parts/{id}?audioStreamID=&subtitleStreamID=) is
 * global state on the token's account: it changes the admin's own Plex apps and every other viewer
 * of the part. A burn-in or audio-switch transcode only needs it in effect until /decision returns
 * (verified live), so it is set, the decision is made, and the prior selection is put back. A
 * per-part lock keeps concurrent resolves of the same part from interleaving those steps.
 */

export type StreamSelection = { audioStreamId?: string; subtitleStreamId?: string };

export type SelectionTarget = {
  baseUrl: string;
  headers: Record<string, string>;
  ratingKey: string;
  partId: string;
  signal?: AbortSignal;
};

const PLEX_TIMEOUT_MS = 10_000;
/** Lock timing (mutable for tests). `lockWaitMs`: how long a resolve waits for another one holding the same part
 *  before it gives up; going ahead would overlap it. `decisionMs`: how long the holder's /decision may take, so a
 *  stalled Plex can't keep the part (and its temporary selection) held. */
export const selectionLimits = { lockWaitMs: 15_000, decisionMs: 20_000 };

const lockTails = new Map<string, Promise<void>>();

/** Wait for every earlier holder of `key`, then hold it until the returned release is called. Rejects
 *  after selectionLimits.lockWaitMs or when `signal` aborts; the key stays held until every earlier holder is done. */
async function acquire(key: string, signal?: AbortSignal): Promise<() => void> {
  const prev = lockTails.get(key);
  let unlock!: () => void;
  const held = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  const tail = (prev ?? Promise.resolve()).then(() => held);
  lockTails.set(key, tail);
  void tail.then(() => {
    if (lockTails.get(key) === tail) lockTails.delete(key);
  });
  const release = () => unlock();
  if (prev) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        prev,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`[plex] part ${key} is still busy with another resolve after ${selectionLimits.lockWaitMs}ms`)),
            selectionLimits.lockWaitMs,
          );
        }),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(signal?.reason);
          if (signal?.aborted) onAbort();
          else signal?.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } catch (err) {
      release();
      throw err;
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }
  return release;
}

type Selection = { audioStreamId?: string; subtitleStreamId: string };

const withTimeout = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(PLEX_TIMEOUT_MS)]) : AbortSignal.timeout(PLEX_TIMEOUT_MS);

/** The part's selection as Plex has it now. Null when it can't be read; an abort of `clientSignal` is rethrown. */
async function readSelection(t: SelectionTarget, clientSignal?: AbortSignal): Promise<Selection | null> {
  try {
    const res = await fetch(`${t.baseUrl}/library/metadata/${t.ratingKey}`, {
      headers: t.headers,
      signal: withTimeout(clientSignal),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      MediaContainer?: {
        Metadata?: Array<{
          Media?: Array<{
            Part?: Array<{ id?: number | string; Stream?: Array<{ id?: number | string; streamType?: number; selected?: boolean }> }>;
          }>;
        }>;
      };
    };
    const part = data.MediaContainer?.Metadata?.[0]?.Media?.flatMap((m) => m.Part ?? []).find(
      (p) => String(p.id) === t.partId,
    );
    if (!part) return null;
    const selected = (type: number) => {
      const s = (part.Stream ?? []).find((x) => x.streamType === type && x.selected && x.id != null);
      return s ? String(s.id) : undefined;
    };
    return { audioStreamId: selected(2), subtitleStreamId: selected(3) ?? "0" };
  } catch (err) {
    clientSignal?.throwIfAborted();
    console.warn(`[plex] reading the stream selection of part ${t.partId} failed:`, err);
    return null;
  }
}

/** PUT a selection on this part only (`allParts=0`: the transcode plays part 0, and other parts keep theirs). */
const selectionQuery = (s: Partial<Selection>) => {
  const q = new URLSearchParams({ allParts: "0" });
  if (s.audioStreamId != null) q.set("audioStreamID", s.audioStreamId);
  if (s.subtitleStreamId != null) q.set("subtitleStreamID", s.subtitleStreamId);
  return q;
};

/**
 * Select `want` on the part for the duration of a transcode decision. Call `restore()` once
 * /decision has returned (in a `finally`): it puts the prior selection back, best-effort, and
 * releases the part. A field someone changed in the meantime (e.g. in a Plex app) is left alone.
 * Run /decision under the returned `signal`: the client's, bounded by `selectionLimits.decisionMs`.
 * If this throws (the client gave up), it has already restored and released.
 *
 * `audioApplied` says whether the part's audio is `want.audioStreamId` for the decision: already selected, or the PUT
 * succeeded. With `audioOnlyIfRestorable`, the audio is left alone (not applied) when the prior audio selection can't
 * be read back (restore needs it), so a change nobody asked for explicitly is never left behind on the shared part.
 */
export async function selectStreamsTransiently(
  t: SelectionTarget,
  want: StreamSelection,
  opts: { audioOnlyIfRestorable?: boolean } = {},
): Promise<{ restore: () => Promise<void>; signal: AbortSignal; audioApplied: boolean }> {
  const release = await acquire(`${t.baseUrl}|${t.partId}`, t.signal);
  let temp: Partial<Selection> | null = null;
  let prior: Selection | null = null;
  const restore = async () => {
    try {
      if (!temp || !prior) return;
      const now = (await readSelection(t)) ?? (await readSelection(t));
      if (!now) {
        console.warn(`[plex] part ${t.partId}: current stream selection unreadable, leaving it as is`);
        return;
      }
      const back: Partial<Selection> = {};
      if (temp.audioStreamId != null && prior.audioStreamId && now.audioStreamId === temp.audioStreamId)
        back.audioStreamId = prior.audioStreamId;
      if (temp.subtitleStreamId != null && now.subtitleStreamId === temp.subtitleStreamId)
        back.subtitleStreamId = prior.subtitleStreamId;
      if (back.audioStreamId == null && back.subtitleStreamId == null) return;
      const res = await fetch(`${t.baseUrl}/library/parts/${t.partId}?${selectionQuery(back).toString()}`, {
        method: "PUT",
        headers: t.headers,
        signal: AbortSignal.timeout(PLEX_TIMEOUT_MS),
      });
      if (!res.ok) console.warn(`[plex] restoring the stream selection of part ${t.partId}: ${res.status}`);
    } catch (err) {
      console.warn(`[plex] restoring the stream selection of part ${t.partId} failed:`, err);
    } finally {
      temp = null;
      release();
    }
  };
  try {
    t.signal?.throwIfAborted();
    prior = await readSelection(t, t.signal);
    const set: Partial<Selection> = {};
    let audioApplied = want.audioStreamId == null || want.audioStreamId === prior?.audioStreamId;
    if (!audioApplied && (prior?.audioStreamId || !opts.audioOnlyIfRestorable)) set.audioStreamId = want.audioStreamId;
    if (want.subtitleStreamId != null && want.subtitleStreamId !== prior?.subtitleStreamId)
      set.subtitleStreamId = want.subtitleStreamId;
    if (set.audioStreamId != null || set.subtitleStreamId != null) {
      temp = set;
      if (!prior) console.warn(`[plex] part ${t.partId}: prior stream selection unknown, it won't be restored`);
      const res = await fetch(`${t.baseUrl}/library/parts/${t.partId}?${selectionQuery(set).toString()}`, {
        method: "PUT",
        headers: t.headers,
        signal: withTimeout(t.signal),
      }).catch(() => null);
      t.signal?.throwIfAborted();
      if (set.audioStreamId != null) audioApplied = res?.ok === true;
    }
    const deadline = AbortSignal.timeout(selectionLimits.decisionMs);
    return { restore, signal: t.signal ? AbortSignal.any([t.signal, deadline]) : deadline, audioApplied };
  } catch (err) {
    await restore();
    throw err;
  }
}
