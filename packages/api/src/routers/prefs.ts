import { protectedProcedure, router } from "../index";
import { toTRPC } from "../lib/to-trpc";
import { getPlaybackPrefs, playbackPrefsSchema, setPlaybackPrefs } from "../services/playback/prefs";

/** The signed-in user's own preferences. Thin wrappers over services/playback/prefs.ts (REST: /api/v1/prefs/playback). */
export const prefsRouter = router({
  playback: protectedProcedure.query(({ ctx }) => getPlaybackPrefs(ctx.prisma, ctx.session.user.id)),
  setPlayback: protectedProcedure
    .input(playbackPrefsSchema)
    .mutation(({ ctx, input }) => setPlaybackPrefs(ctx.prisma, ctx.session.user.id, input).catch(toTRPC)),
});
