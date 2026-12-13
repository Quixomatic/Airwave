import { describe, expect, spyOn, test } from "bun:test";

process.env.SKIP_ENV_VALIDATION = "1";

const { clearAiGenerated } = await import("./tools");

type Pkg = { id: string; name: string; aiGenerated: boolean };
type Ch = { id: string; aiGenerated: boolean; packageId: string | null };

/** Just enough of Prisma for clearAiGenerated, over in-memory rows. Records every query's arguments. */
function fakePrisma(packages: Pkg[], channels: Ch[], calls: Record<string, unknown[]>) {
  const pkgOf = (c: Ch) => packages.find((p) => p.id === c.packageId);
  const record = (name: string, args: unknown) => (calls[name] ??= []).push(args);
  return {
    channel: {
      deleteMany: async ({ where }: { where: { aiGenerated: boolean } }) => {
        const before = channels.length;
        channels.splice(0, channels.length, ...channels.filter((c) => c.aiGenerated !== where.aiGenerated));
        return { count: before - channels.length };
      },
      updateMany: async ({ where }: { where: { package: { aiGenerated: boolean } } }) => {
        let count = 0;
        for (const c of channels) {
          if (pkgOf(c)?.aiGenerated === where.package.aiGenerated) {
            c.packageId = null;
            count++;
          }
        }
        return { count };
      },
    },
    channelPackage: {
      findMany: async (args: unknown) => {
        record("channelPackage.findMany", args);
        return packages
          .filter((p) => p.aiGenerated && channels.some((c) => c.packageId === p.id && !c.aiGenerated))
          .map((p) => ({
            id: p.id,
            name: p.name,
            channels: channels.filter((c) => c.packageId === p.id && !c.aiGenerated).map((c) => ({ id: c.id })),
          }));
      },
      update: async ({ where, data }: { where: { id: string }; data: { aiGenerated: boolean } }) => {
        const p = packages.find((x) => x.id === where.id)!;
        p.aiGenerated = data.aiGenerated;
        return p;
      },
      deleteMany: async (args: { where: { aiGenerated: boolean } }) => {
        record("channelPackage.deleteMany", args);
        const before = packages.length;
        packages.splice(0, packages.length, ...packages.filter((p) => p.aiGenerated !== args.where.aiGenerated));
        return { count: before - packages.length };
      },
    },
  };
}

describe("clearAiGenerated keeps manual channels' package membership (#81)", () => {
  test("an AI package holding a manual channel is adopted, not deleted; pure-AI packages still go", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const packages: Pkg[] = [
      { id: "mixed", name: "Kids\nFake", aiGenerated: true },
      { id: "pure", name: "Pure AI", aiGenerated: true },
      { id: "manual", name: "Mine", aiGenerated: false },
    ];
    const channels: Ch[] = [
      { id: "ai-1", aiGenerated: true, packageId: "mixed" },
      { id: "hand-1", aiGenerated: false, packageId: "mixed" },
      { id: "ai-2", aiGenerated: true, packageId: "pure" },
      { id: "hand-2", aiGenerated: false, packageId: "manual" },
    ];
    const calls: Record<string, unknown[]> = {};
    const result = await clearAiGenerated(fakePrisma(packages, channels, calls) as never, "both");

    // The cleanup boundary: only AI packages, and only those holding a non-AI channel are adopted.
    expect(calls["channelPackage.findMany"]).toEqual([
      expect.objectContaining({ where: { aiGenerated: true, channels: { some: { aiGenerated: false } } } }),
    ]);
    expect(calls["channelPackage.deleteMany"]).toEqual([{ where: { aiGenerated: true } }]);

    expect(result).toEqual({
      channelsDeleted: 2,
      packagesDeleted: 1,
      packagesKept: [{ id: "mixed", name: "Kids\nFake", manualChannels: 1 }],
    });
    expect(packages.map((p) => [p.id, p.aiGenerated])).toEqual([
      ["mixed", false],
      ["manual", false],
    ]);
    expect(channels).toEqual([
      { id: "hand-1", aiGenerated: false, packageId: "mixed" },
      { id: "hand-2", aiGenerated: false, packageId: "manual" },
    ]);
    const logged = warn.mock.calls.flat().join("\n");
    expect(logged).toContain('kept package "Kids\\nFake" (mixed): it holds 1 non-AI channel(s)');
    warn.mockRestore();
  });
});
