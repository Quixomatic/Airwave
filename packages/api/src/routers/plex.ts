import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { adminProcedure, router } from "../index";
import { runJob } from "../services/jobs/scheduler";
import * as plex from "../services/plex/client";
import { importPlexUsers } from "../services/plex/import-users";
import { syncLibraries } from "../services/plex/sync-libraries";
import { encryptToken } from "../services/plex/token";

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
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Capture the server's current off-network connection URIs (remote/relay) so a TV app
      // away from home can fall back to them. Best-effort — the hourly plex-connection-refresh
      // job keeps them current (and handles dynamic-WAN-IP drift), so a hiccup here is fine.
      const conns = await plex
        .resolveConnectionUrls(input.clientId, input.token, input.machineIdentifier)
        .catch(() => null);
      const data = {
        type: "PLEX" as const,
        name: input.name,
        baseUrl: input.baseUrl,
        remoteUrl: conns?.remoteUrl ?? null,
        relayUrl: conns?.relayUrl ?? null,
        machineIdentifier: input.machineIdentifier,
        token: encryptToken(input.token), // encrypted at rest — decrypt via services/plex/token
        clientIdentifier: input.clientId,
        webAppUrl: input.webAppUrl ?? null,
        ownerUserId: ctx.session.user.id,
        enabled: true,
        isDefault: true,
      };
      const existing = await ctx.prisma.mediaSource.findFirst({
        where: { machineIdentifier: input.machineIdentifier },
      });
      // Re-saving a connected server (Change connection) updates it in place: keep its label, and keep
      // its Web App URL override unless a new one was entered.
      const { name: _name, webAppUrl, ...connection } = data;
      const source = existing
        ? await ctx.prisma.mediaSource.update({
            where: { id: existing.id },
            data: input.webAppUrl ? { ...connection, webAppUrl } : connection,
          })
        : await ctx.prisma.mediaSource.create({ data });
      await syncLibraries(ctx.prisma, source);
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
