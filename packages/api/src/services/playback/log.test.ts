import { beforeAll, describe, expect, test } from "bun:test";

import type { PrismaClient } from "@airwave/db";

// log.ts pulls in the Prisma client, which validates the server env at import time; the fake below never
// touches a database, so placeholder values are enough.
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.BETTER_AUTH_SECRET ??= "x".repeat(32);
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";

let logPlayback: typeof import("./log").logPlayback;
beforeAll(async () => {
  ({ logPlayback } = await import("./log"));
});

type CreateArgs = { data: Record<string, unknown>; select?: unknown };

/** A fake `playbackLog.create` that records each call and can reject inserts carrying diagnostics. */
function fake(opts: { rejectDiagnostics?: boolean } = {}) {
  const calls: CreateArgs[] = [];
  const prisma = {
    playbackLog: {
      create: async (args: CreateArgs) => {
        calls.push(args);
        if (opts.rejectDiagnostics && "diagnostics" in args.data) throw new Error('column "diagnostics" does not exist');
        return { id: `row${calls.length}` };
      },
    },
  } as unknown as PrismaClient;
  return { prisma, calls };
}

describe("logPlayback", () => {
  test("keeps diagnostics on a problem row", async () => {
    const { prisma, calls } = fake();
    await logPlayback(prisma, "u1", { outcome: "stalled", diagnostics: { remainingS: 4 } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.data.diagnostics).toEqual({ remainingS: 4 });
  });

  test("drops diagnostics on a healthy row", async () => {
    const { prisma, calls } = fake();
    await logPlayback(prisma, "u1", { outcome: "playing", diagnostics: { remainingS: 4 } });
    expect(calls).toHaveLength(1);
    expect("diagnostics" in calls[0]!.data).toBe(false);
  });

  test("an insert without diagnostics never names the column", async () => {
    const { prisma, calls } = fake({ rejectDiagnostics: true });
    const res = await logPlayback(prisma, "u1", { outcome: "error", error: "boom" });
    expect(res).toEqual({ ok: true, id: "row1" });
    expect(calls).toHaveLength(1);
  });

  test("if saving diagnostics fails, the event is saved without them", async () => {
    const { prisma, calls } = fake({ rejectDiagnostics: true });
    const res = await logPlayback(prisma, "u1", { outcome: "stalled", error: "frozen", diagnostics: { a: 1 } });
    expect(res).toEqual({ ok: true, id: "row2" });
    expect(calls).toHaveLength(2);
    expect("diagnostics" in calls[1]!.data).toBe(false);
    expect(calls[1]!.data.error).toBe("frozen");
  });
});
