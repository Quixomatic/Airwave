import { describe, expect, test } from "bun:test";

import type { PrismaClient } from "@airwave/db";

import { ApiError } from "../errors";
import { assertPlanLibraries, planPresetBuild } from "./plan";
import { hashPresetChannel, PRESET_CHANNELS_BY_KEY } from "./presets";
import { assertPresetLibraries, defaultPresetSourceId, NoPresetLibrariesError } from "./preset-source";

type Source = { id: string; enabled: boolean; isDefault: boolean; createdAt: Date };
type Library = { mediaSourceId: string; type: string; enabled: boolean };
type Chan = { id: string; name: string; number: number; callsign: string | null; mediaSourceId: string; generated: boolean; presetKey: string | null; presetRev: string | null };

/** A mock Prisma that honors the where/orderBy shapes the preset source + plan code uses. */
function makePrisma(opts: { sources?: Source[]; libraries?: Library[]; channels?: Chan[] }) {
  const sources = opts.sources ?? [];
  const libraries = opts.libraries ?? [];
  const channels = opts.channels ?? [];
  return {
    mediaSource: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === "missing" ? null : { baseUrl: "http://plex.invalid" }),
      findFirst: ({ where, orderBy }: { where: { enabled?: boolean }; orderBy?: Record<string, "asc" | "desc">[] }) => {
        let rows = sources.filter((s) => where.enabled === undefined || s.enabled === where.enabled);
        for (const o of [...(orderBy ?? [])].reverse()) {
          const [k, dir] = Object.entries(o)[0]!;
          rows = [...rows].sort((a, b) => {
            const av = Number(a[k as keyof Source]);
            const bv = Number(b[k as keyof Source]);
            return dir === "asc" ? av - bv : bv - av;
          });
        }
        return Promise.resolve(rows[0] ? { id: rows[0].id } : null);
      },
    },
    mediaLibrary: {
      count: ({ where }: { where: { mediaSourceId: string; enabled: boolean; type: { in: string[] } } }) =>
        Promise.resolve(
          libraries.filter(
            (l) => l.mediaSourceId === where.mediaSourceId && l.enabled === where.enabled && where.type.in.includes(l.type),
          ).length,
        ),
    },
    channel: {
      findMany: ({ where }: { where?: { generated?: boolean; mediaSourceId?: string } }) =>
        Promise.resolve(
          channels
            .filter((c) => !where || ((where.generated === undefined || c.generated === where.generated) && (where.mediaSourceId === undefined || c.mediaSourceId === where.mediaSourceId)))
            .map((c) => ({ ...c, package: null })),
        ),
    },
  } as unknown as PrismaClient;
}

const day = (n: number) => new Date(2026, 0, n);

describe("defaultPresetSourceId", () => {
  test("prefers the default source even when an older source was inserted first", async () => {
    const prisma = makePrisma({
      sources: [
        { id: "old", enabled: true, isDefault: false, createdAt: day(1) },
        { id: "default", enabled: true, isDefault: true, createdAt: day(5) },
      ],
    });
    expect(await defaultPresetSourceId(prisma)).toBe("default");
  });

  test("falls back to the oldest enabled source, regardless of row order", async () => {
    const prisma = makePrisma({
      sources: [
        { id: "newer", enabled: true, isDefault: false, createdAt: day(9) },
        { id: "disabled", enabled: false, isDefault: true, createdAt: day(1) },
        { id: "oldest", enabled: true, isDefault: false, createdAt: day(2) },
      ],
    });
    expect(await defaultPresetSourceId(prisma)).toBe("oldest");
  });

  test("returns null with no enabled source", async () => {
    expect(await defaultPresetSourceId(makePrisma({}))).toBeNull();
  });
});

describe("assertPresetLibraries", () => {
  test("throws a 412 naming the problem when no movie/TV library is enabled", async () => {
    const prisma = makePrisma({
      libraries: [
        { mediaSourceId: "s1", type: "artist", enabled: true },
        { mediaSourceId: "s1", type: "movie", enabled: false },
        { mediaSourceId: "other", type: "show", enabled: true },
      ],
    });
    const err = await assertPresetLibraries(prisma, "s1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(412);
    expect((err as ApiError).message).toContain("no enabled movie or TV libraries");
  });

  test("a missing or unconnected source is a 404, not the library message", async () => {
    const err = await assertPresetLibraries(makePrisma({}), "missing").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).message).toContain("not found or not connected");
  });

  test("passes when at least one movie or TV library is enabled", async () => {
    const prisma = makePrisma({ libraries: [{ mediaSourceId: "s1", type: "show", enabled: true }] });
    await expect(assertPresetLibraries(prisma, "s1")).resolves.toBeUndefined();
  });
});

describe("planPresetBuild", () => {
  const selection = { channelKeys: ["series-central", "movie-marquee"] };

  test("a source with libraries plans channel creates for the selection", async () => {
    const prisma = makePrisma({
      libraries: [
        { mediaSourceId: "s1", type: "movie", enabled: true },
        { mediaSourceId: "s1", type: "show", enabled: true },
      ],
    });
    const plan = await planPresetBuild(prisma, "s1", { selection });
    expect(plan.create.map((op) => op.channelKey).sort()).toEqual(["movie-marquee", "series-central"]);
    expect(plan.create.every((op) => op.assignedNumber != null && op.presetRev)).toBe(true);
  });

  test("a source with no movie/TV library fails loudly instead of applying empty creates", async () => {
    const prisma = makePrisma({ libraries: [{ mediaSourceId: "s1", type: "artist", enabled: true }] });
    const plan = await planPresetBuild(prisma, "s1", { selection });
    const err = await assertPlanLibraries(prisma, "s1", plan).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NoPresetLibrariesError);
    expect((err as ApiError).status).toBe(412);
  });

  test("turning every channel off still plans the deletes without any library", async () => {
    const prisma = makePrisma({
      channels: [
        { id: "c1", name: "Series Central", number: 8, callsign: "SRSCT", mediaSourceId: "s1", generated: true, presetKey: "series-central", presetRev: "x" },
      ],
    });
    const plan = await planPresetBuild(prisma, "s1", { selection: { channelKeys: [] } });
    expect(plan.delete.map((op) => op.channelId)).toEqual(["c1"]);
    expect(plan.create).toHaveLength(0);
    await expect(assertPlanLibraries(prisma, "s1", plan)).resolves.toBeUndefined();
  });

  test("keeping an unchanged channel while deleting another needs no library", async () => {
    const prisma = makePrisma({
      channels: [
        { id: "c1", name: "The Shuffle", number: 19, callsign: "SHFFL", mediaSourceId: "s1", generated: true, presetKey: "shuffle", presetRev: "x" },
        { id: "c2", name: "Series Central", number: 8, callsign: "SRSCT", mediaSourceId: "s1", generated: true, presetKey: "series-central", presetRev: hashPresetChannel(PRESET_CHANNELS_BY_KEY.get("series-central")!.channel) },
      ],
    });
    const plan = await planPresetBuild(prisma, "s1", { selection: { channelKeys: ["series-central"] } });
    expect(plan.delete.map((op) => op.channelId)).toEqual(["c1"]);
    expect(plan.unchanged.map((op) => op.channelId)).toEqual(["c2"]);
    await expect(assertPlanLibraries(prisma, "s1", plan)).resolves.toBeUndefined();
  });
});
