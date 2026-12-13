import type { PrismaClient } from "@airwave/db";

import { ApiError } from "../errors";

/** Library types the preset catalog draws from (`MediaType` in presets.ts). */
const PRESET_LIBRARY_TYPES = ["movie", "show"];

/**
 * The source the preset generator targets when the caller doesn't name one: the default source, then the
 * oldest. Ordered explicitly (matching REST `/connections`) so the pick is stable — an unordered
 * `findFirst` returns whichever row Postgres reads first, which can change after any row update.
 */
export async function defaultPresetSourceId(prisma: PrismaClient): Promise<string | null> {
  const source = await prisma.mediaSource.findFirst({
    where: { enabled: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  return source?.id ?? null;
}

/** The source has no enabled movie/TV library — a source-local precondition, distinct from other 412s. */
export class NoPresetLibrariesError extends ApiError {
  constructor() {
    super(
      412,
      "This media source has no enabled movie or TV libraries, so preset channels have nothing to draw from. " +
        "Rescan or enable its libraries under Sources, then try again.",
    );
    this.name = "NoPresetLibrariesError";
  }
}

/**
 * Throw a 412 when the source has no enabled movie or TV library. Without one every preset resolves to
 * zero items, so preview shows 0 everywhere and the build skips every channel — fail loudly instead.
 */
export async function assertPresetLibraries(prisma: PrismaClient, sourceId: string): Promise<void> {
  const count = await prisma.mediaLibrary.count({
    where: { mediaSourceId: sourceId, enabled: true, type: { in: PRESET_LIBRARY_TYPES } },
  });
  if (count === 0) throw new NoPresetLibrariesError();
}

/**
 * Run a preset build for each source, skipping (with a warning) any source that has no movie/TV library so
 * later sources still build. Any other error still aborts the loop. Throws only when EVERY source was skipped,
 * so a run that built nothing doesn't report success.
 */
export async function buildEachPresetSource(
  sources: { id: string; name: string }[],
  build: (sourceId: string) => Promise<unknown>,
  beforeEach?: () => void,
): Promise<{ skipped: string[] }> {
  const skipped: string[] = [];
  for (const source of sources) {
    beforeEach?.();
    try {
      await build(source.id);
    } catch (err) {
      if (!(err instanceof NoPresetLibrariesError)) throw err;
      console.warn(`[generator] skipped source "${source.name}": no enabled movie or TV libraries`);
      skipped.push(source.name);
    }
  }
  if (sources.length > 0 && skipped.length === sources.length) {
    throw new ApiError(412, `No source has an enabled movie or TV library (${skipped.join(", ")}). Rescan or enable libraries under Sources.`);
  }
  return { skipped };
}
