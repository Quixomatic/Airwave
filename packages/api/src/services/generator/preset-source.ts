import type { PrismaClient } from "@airwave/db";

import { preconditionFailed } from "../errors";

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

/**
 * Throw a 412 when the source has no enabled movie or TV library. Without one every preset resolves to
 * zero items, so preview shows 0 everywhere and the build skips every channel — fail loudly instead.
 */
export async function assertPresetLibraries(prisma: PrismaClient, sourceId: string): Promise<void> {
  const count = await prisma.mediaLibrary.count({
    where: { mediaSourceId: sourceId, enabled: true, type: { in: PRESET_LIBRARY_TYPES } },
  });
  if (count === 0) {
    throw preconditionFailed(
      "This media source has no enabled movie or TV libraries, so preset channels have nothing to draw from. " +
        "Rescan or enable its libraries under Sources, then try again.",
    );
  }
}
