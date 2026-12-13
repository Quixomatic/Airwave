import type { Prisma } from "@airwave/db";

/** Outcomes that mean playback went wrong — the admin "Problems" filter + the GitHub report. */
export const PROBLEM_OUTCOMES = ["stalled", "error", "not_decoding"] as const;

/** Upper bound on a stored diagnostics blob (serialized), so a misbehaving client can't bloat the table. */
export const MAX_DIAGNOSTICS_BYTES = 16 * 1024;

/** Accept only a plain JSON object within the size cap; an oversized one is replaced by a marker so the row
 *  still records that the client tried. Anything else (array, scalar, unserializable) is dropped. */
export function sanitizeDiagnostics(value: unknown): Prisma.InputJsonValue | undefined {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return undefined;
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return undefined;
  }
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > MAX_DIAGNOSTICS_BYTES) return { truncated: true, bytes };
  return JSON.parse(json) as Prisma.InputJsonValue;
}
