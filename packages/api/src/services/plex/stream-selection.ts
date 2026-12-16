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

const RESTORE_TIMEOUT_MS = 10_000;

const lockTails = new Map<string, Promise<void>>();

/** Wait for every earlier holder of `key`, then hold it until the returned release is called. */
async function acquire(key: string): Promise<() => void> {
  const prev = lockTails.get(key);
  let unlock!: () => void;
  const held = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  const tail = (prev ?? Promise.resolve()).then(() => held);
  lockTails.set(key, tail);
  if (prev) await prev;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    unlock();
    if (lockTails.get(key) === tail) lockTails.delete(key);
  };
}

type PriorSelection = { audioStreamId?: string; subtitleStreamId: string };

/** The part's selection as Plex has it now (read inside the lock, so it can't be another resolve's
 *  transient one). Null when it can't be read; an abort is rethrown. */
async function readSelection(t: SelectionTarget): Promise<PriorSelection | null> {
  try {
    const res = await fetch(`${t.baseUrl}/library/metadata/${t.ratingKey}`, { headers: t.headers, signal: t.signal });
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
    t.signal?.throwIfAborted();
    console.warn(`[plex] reading the stream selection of part ${t.partId} failed:`, err);
    return null;
  }
}

/**
 * Select `want` on the part for the duration of a transcode decision. Call `restore()` once
 * /decision has returned (in a `finally`): it puts the prior selection back, best-effort, and
 * releases the part. If this throws (the client gave up), it has already restored and released.
 */
export async function selectStreamsTransiently(
  t: SelectionTarget,
  want: StreamSelection,
): Promise<{ restore: () => Promise<void> }> {
  const release = await acquire(`${t.baseUrl}|${t.partId}`);
  let back: URLSearchParams | null = null;
  const restore = async () => {
    try {
      if (!back) return;
      const res = await fetch(`${t.baseUrl}/library/parts/${t.partId}?${back.toString()}`, {
        method: "PUT",
        headers: t.headers,
        signal: AbortSignal.timeout(RESTORE_TIMEOUT_MS),
      });
      if (!res.ok) console.warn(`[plex] restoring the stream selection of part ${t.partId}: ${res.status}`);
    } catch (err) {
      console.warn(`[plex] restoring the stream selection of part ${t.partId} failed:`, err);
    } finally {
      back = null;
      release();
    }
  };
  try {
    t.signal?.throwIfAborted();
    const prior = await readSelection(t);
    const set = new URLSearchParams({ allParts: "1" });
    const undo = new URLSearchParams({ allParts: "1" });
    if (want.audioStreamId != null && want.audioStreamId !== prior?.audioStreamId) {
      set.set("audioStreamID", want.audioStreamId);
      if (prior?.audioStreamId) undo.set("audioStreamID", prior.audioStreamId);
    }
    if (want.subtitleStreamId != null && want.subtitleStreamId !== prior?.subtitleStreamId) {
      set.set("subtitleStreamID", want.subtitleStreamId);
      if (prior) undo.set("subtitleStreamID", prior.subtitleStreamId);
    }
    if (set.size > 1) {
      if (undo.size > 1) back = undo;
      if (!prior) console.warn(`[plex] part ${t.partId}: prior stream selection unknown, it won't be restored`);
      await fetch(`${t.baseUrl}/library/parts/${t.partId}?${set.toString()}`, {
        method: "PUT",
        headers: t.headers,
        signal: t.signal,
      }).catch(() => {});
      t.signal?.throwIfAborted();
    }
    return { restore };
  } catch (err) {
    await restore();
    throw err;
  }
}
