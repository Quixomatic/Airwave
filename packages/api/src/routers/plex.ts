import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { adminProcedure, router } from "../index";
import { ApiError } from "../services/errors";
import { runJob } from "../services/jobs/scheduler";
import * as plex from "../services/plex/client";
import { importPlexUsers } from "../services/plex/import-users";
import { describeConnectError, saveConnection } from "../services/plex/save-connection";
import { syncLibraries } from "../services/plex/sync-libraries";

export const plexRouter = router({
  /** Begin "Sign in with Plex": create a pin + the hosted auth URL. */
  createAuthPin: adminProcedure.mutation(async () => {
    const clientId = crypto.randomUUID();
    const { id, code } = await plex.createPin(clientId);
    return { pinId: id, code, clientId, authUrl: plex.buildAuthUrl(clientId, code) };
  }),

  /** Poll the pin; once approved, return the token + Plex account. */
  checkAuthPin: adminProcedure
    .input(z.object({ pinId: z.number(), clientId: z.string() }))
    .query(async ({ input }) => {
      const token = await plex.getPinToken(input.clientId, input.pinId);
      if (!token) return { authorized: false as const };
      const user = await plex.getPlexUser(input.clientId, token);
      return { authorized: true as const, token, user };
    }),

  /** List the Plex servers this token can reach (owned + shared). */
  listServers: adminProcedure
    .input(z.object({ clientId: z.string(), token: z.string() }))
    .query(async ({ input }) => plex.getServers(input.clientId, input.token)),

  /** Save the chosen server as a MediaSource + sync its libraries. */
  saveConnection: adminProcedure
    .input(
      z.object({
        clientId: z.string(),
        token: z.string(),
        name: z.string(),
        machineIdentifier: z.string(),
        baseUrl: z.string().url(),
        webAppUrl: z.string().url().optional(),
        sourceId: z.string().optional(),
        allowInsecure: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const source = await saveConnection(ctx.prisma, input, ctx.session.user.id).catch((err: unknown) => {
        if (err instanceof ApiError) {
          throw new TRPCError({ code: err.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: err.message });
        }
        throw err;
      });
      await syncLibraries(ctx.prisma, source).catch((err: unknown) => {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Saved the connection, but syncing its libraries failed. ${describeConnectError(err, source.baseUrl ?? input.baseUrl)}`,
        });
      });
      // Auto-start a full metadata sync in the background so a freshly connected source flows
      // never → syncing → synced on its own (the source page + onboarding checklist show the spinner
      // live). Fire-and-forget: runJob no-ops if the sync is already running, and it syncs every
      // enabled source — including the one we just added — through the normal job path.
      void runJob("metadata-sync");
      return { id: source.id, name: source.name };
    }),

  /** Import the connected server's shared users as Viewer accounts. */
  importUsers: adminProcedure.mutation(async ({ ctx }) => {
    const source = await ctx.prisma.mediaSource.findFirst({
      where: { type: "PLEX" },
      orderBy: { createdAt: "asc" },
    });
    if (!source) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Connect a Plex server first.",
      });
    }
    return importPlexUsers(ctx.prisma, source);
  }),
});
