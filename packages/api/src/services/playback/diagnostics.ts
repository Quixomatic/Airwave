import type { Prisma } from "@airwave/db";

/** Outcomes that mean playback went wrong — the admin "Problems" filter + the GitHub report. */
export const PROBLEM_OUTCOMES = ["stalled", "error", "not_decoding"] as const;

export const isProblemOutcome = (outcome: string | null | undefined): boolean =>
  !!outcome && (PROBLEM_OUTCOMES as readonly string[]).includes(outcome);

/** Upper bound on a stored diagnostics blob (serialized), so a misbehaving client can't bloat the table. */
export const MAX_DIAGNOSTICS_BYTES = 16 * 1024;

/** Postgres JSONB can't store U+0000 in a key or string — it rejects the whole row. */
const stripNul = (s: string) => s.replaceAll("\u0000", "");

/** JSON round-trip with NUL stripped from every key and string (a throwing toJSON/cycle propagates). */
function stripNulDeep(value: unknown): unknown {
  if (typeof value === "string") return stripNul(value);
  if (Array.isArray(value)) return value.map(stripNulDeep);
  if (value && typeof value === "object") {
    // Null prototype: a key that becomes "__proto__" after stripping stays an ordinary property.
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value)) out[stripNul(k)] = stripNulDeep(v);
    return out;
  }
  return value;
}

/** Accept only a plain JSON object within the size cap; an oversized one is replaced by a marker so the row
 *  still records that the client tried. Anything else (array, scalar, unserializable) is dropped, and NUL
 *  characters are stripped from keys and strings so the insert can't fail on them. */
export function sanitizeDiagnostics(value: unknown): Prisma.InputJsonValue | undefined {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return undefined;
  let json: string;
  try {
    json = JSON.stringify(value);
    json = JSON.stringify(stripNulDeep(JSON.parse(json)));
  } catch {
    return undefined;
  }
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > MAX_DIAGNOSTICS_BYTES) return { truncated: true, bytes };
  return JSON.parse(json) as Prisma.InputJsonValue;
}
