import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { adminProcedure, router } from "../index";
import { toTRPC } from "../lib/to-trpc";
import { generateLineup } from "../services/generator/generate";
import { defaultPresetSourceId } from "../services/generator/preset-source";

export const generatorRouter = router({
  /** Refresh only the generated packages' metadata (name / icon / tint / …). */
  regeneratePackages: adminProcedure.mutation(async ({ ctx }) => {
    const sourceId = await defaultPresetSourceId(ctx.prisma);
    if (!sourceId) throw new TRPCError({ code: "NOT_FOUND", message: "No connected source." });
    return generateLineup(ctx.prisma, sourceId, { scope: "packages" });
  }),

  /** Rebuild the channels of one generated package. */
  regeneratePackage: adminProcedure
    .input(z.object({ packageKey: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const sourceId = await defaultPresetSourceId(ctx.prisma);
      if (!sourceId) throw new TRPCError({ code: "NOT_FOUND", message: "No connected source." });
      return generateLineup(ctx.prisma, sourceId, { scope: { packageKey: input.packageKey } }).catch(toTRPC);
    }),
});
