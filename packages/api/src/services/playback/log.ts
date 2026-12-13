import { Prisma, type PrismaClient } from "@airwave/db";

import type { GuideMeta } from "../plex/client";
import { isProblemOutcome, PROBLEM_OUTCOMES, sanitizeDiagnostics } from "./diagnostics";

/**
 * Records one tune attempt's full diagnostics to `PlaybackLog` — so test results
 * live in the DB (reviewable) instead of on the TV's debug overlay. The client
 * sends this when a tune settles (playing / not-decoding) or errors.
 */
export type PlaybackLogInput = {
  deviceId?: string | null;
  channelId?: string | null;
  channelName?: string | null;
  ratingKey?: string | null;
  title?: string | null;
  mode?: string | null;
  sourceContainer?: string | null;
  sourceVideoCodec?: string | null;
  sourceAudioCodec?: string | null;
  decision?: Prisma.InputJsonValue;
  caps?: Prisma.InputJsonValue;
  connection?: string | null;
  outcome?: string | null;
  decodedWidth?: number | null;
  decodedHeight?: number | null;
  readyState?: number | null;
  error?: string | null;
  /** Free-form client diagnostics (a JSON object) for a problem row — see `sanitizeDiagnostics`. */
  diagnostics?: unknown;
};


/** A flat view of the Plex delivery decision — declared so the tRPC output type stays shallow (the raw
 *  Prisma JsonValue is deeply recursive and blows up client-side type inference — TS2589). */
type StreamDecision = {
  videoDecision?: string;
  audioDecision?: string;
  videoCodec?: string;
  audioCodec?: string;
  container?: string;
} | null;

/** Recent play logs across all users — the admin "Recent sessions & play logs" view. Each row is one
 *  tune attempt with its full delivery diagnostics (mode/codecs/decision/connection/outcome). */
export async function listRecentPlaybackLogs(
  prisma: PrismaClient,
  limit = 30,
  opts: { problemsOnly?: boolean } = {},
) {
  const rows = await prisma.playbackLog.findMany({
    where: opts.problemsOnly ? { outcome: { in: [...PROBLEM_OUTCOMES] } } : undefined,
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
    // Explicit columns (no `diagnostics`): the list never needs the blob, and it keeps working on a schema
    // that predates the column.
    select: {
      id: true,
      deviceId: true,
      channelId: true,
      channelName: true,
      ratingKey: true,
      title: true,
      mode: true,
      sourceContainer: true,
      sourceVideoCodec: true,
      sourceAudioCodec: true,
      decision: true,
      connection: true,
      outcome: true,
      decodedWidth: true,
      decodedHeight: true,
      error: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
    },
  });
  // Resolve each item's PORTRAIT poster key (the show's grandparentRatingKey for episodes, else the item's
  // own) in one batch, so tiles show the show/movie poster — not a landscape episode still.
  const ratingKeys = [...new Set(rows.map((r) => r.ratingKey).filter((k): k is string => !!k))];
  const items = ratingKeys.length
    ? await prisma.mediaItem.findMany({
        where: { ratingKey: { in: ratingKeys } },
        select: { ratingKey: true, guide: true },
      })
    : [];
  const posterKeyByRating = new Map<string, string>();
  for (const it of items) {
    if (posterKeyByRating.has(it.ratingKey)) continue;
    const g = it.guide as GuideMeta | null;
    posterKeyByRating.set(it.ratingKey, g?.showRatingKey ?? it.ratingKey);
  }
  return rows.map((r) => {
    const posterKey = r.ratingKey ? (posterKeyByRating.get(r.ratingKey) ?? r.ratingKey) : null;
    return {
    id: r.id,
    user: r.user.name || r.user.email,
    deviceId: r.deviceId,
    channelId: r.channelId,
    channelName: r.channelName,
    ratingKey: r.ratingKey,
    thumbPath: posterKey ? `/library/metadata/${posterKey}/thumb` : null,
    title: r.title,
    mode: r.mode,
    sourceContainer: r.sourceContainer,
    sourceVideoCodec: r.sourceVideoCodec,
    sourceAudioCodec: r.sourceAudioCodec,
    decision: (r.decision ?? null) as unknown as StreamDecision,
    connection: r.connection,
    outcome: r.outcome,
    decodedWidth: r.decodedWidth,
    decodedHeight: r.decodedHeight,
    error: r.error,
    createdAt: r.createdAt,
    };
  });
}

/** Prisma's own validation, or a database error outside the P1xxx connection/timeout class. */
function isConfirmedRejection(err: unknown): err is Error {
  if (err instanceof Prisma.PrismaClientValidationError) return true;
  return err instanceof Prisma.PrismaClientKnownRequestError && !err.code.startsWith("P1");
}

/** Save one play-log row. Client `diagnostics` are kept only on problem rows (freeze / error / no frames)
 *  and are strictly optional: if saving them fails for any reason (a value Postgres rejects, a schema that
 *  predates the column), the row is saved again without them, so the core event is never lost. */
export async function logPlayback(prisma: PrismaClient, userId: string, i: PlaybackLogInput) {
  const data = {
    userId,
    deviceId: i.deviceId ?? null,
    channelId: i.channelId ?? null,
    channelName: i.channelName ?? null,
    ratingKey: i.ratingKey ?? null,
    title: i.title ?? null,
    mode: i.mode ?? null,
    sourceContainer: i.sourceContainer ?? null,
    sourceVideoCodec: i.sourceVideoCodec ?? null,
    sourceAudioCodec: i.sourceAudioCodec ?? null,
    decision: i.decision ?? Prisma.JsonNull,
    caps: i.caps ?? Prisma.JsonNull,
    connection: i.connection ?? null,
    outcome: i.outcome ?? null,
    decodedWidth: i.decodedWidth ?? null,
    decodedHeight: i.decodedHeight ?? null,
    readyState: i.readyState ?? null,
    error: i.error ?? null,
  };
  const diagnostics = isProblemOutcome(i.outcome) ? sanitizeDiagnostics(i.diagnostics) : undefined;
  if (diagnostics !== undefined) {
    try {
      const row = await prisma.playbackLog.create({ data: { ...data, diagnostics }, select: { id: true } });
      return { ok: true as const, id: row.id };
    } catch (err) {
      // Retry only when the database definitely rejected the statement (nothing was written). A connection
      // failure could hide a committed insert, and a second insert would then duplicate the event.
      if (!isConfirmedRejection(err)) throw err;
      console.warn("[playback-log] saving diagnostics failed; saving the event without them:", err.message);
    }
  }
  const row = await prisma.playbackLog.create({ data, select: { id: true } });
  return { ok: true as const, id: row.id };
}
