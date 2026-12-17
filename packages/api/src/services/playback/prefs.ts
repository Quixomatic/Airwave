import type { PrismaClient } from "@airwave/db";
import { z } from "zod";

import { badRequest } from "../errors";
import { MAX_LANGS, parseLanguageList } from "../plex/subtitles";

/**
 * Per-user playback language preferences: whether subtitles come on by themselves, in which languages, and which
 * audio languages the user prefers. Stored on the server so they follow the user to every device; each client keeps
 * a local copy (it works offline and is what it sends on /media) and syncs it with these. The server applies them at
 * /media from the query the client sends (plex/subtitles.ts resolveSubtitlePreference), not from this row.
 */

const langList = z
  .array(z.string().max(35))
  .max(MAX_LANGS)
  .default([])
  .transform((langs) => parseLanguageList(langs.join(",")));

export const playbackPrefsSchema = z.object({
  subtitleMode: z.enum(["off", "on", "forced-only", "auto"]).default("off"),
  /** Subtitle languages, most preferred first. Empty: the device's own language. */
  subtitleLangs: langList,
  preferSdh: z.boolean().default(false),
  /** Audio languages, most preferred first. Empty: the file's default track. */
  audioLangs: langList,
});

export type PlaybackPrefs = z.output<typeof playbackPrefsSchema>;

export type StoredPlaybackPrefs = { prefs: PlaybackPrefs | null; updatedAt: string | null };

/** The user's preferences (`prefs: null` when they never saved any) and when they last changed. */
export async function getPlaybackPrefs(prisma: PrismaClient, userId: string): Promise<StoredPlaybackPrefs> {
  const row = await prisma.userPreference.findUnique({ where: { userId }, select: { playback: true, updatedAt: true } });
  if (!row?.playback) return { prefs: null, updatedAt: null };
  const parsed = playbackPrefsSchema.safeParse(row.playback);
  return { prefs: parsed.success ? parsed.data : null, updatedAt: row.updatedAt.toISOString() };
}

/** Replace the user's preferences. Unknown language values are dropped; anything else invalid is a 400. */
export async function setPlaybackPrefs(prisma: PrismaClient, userId: string, input: unknown): Promise<StoredPlaybackPrefs> {
  const parsed = playbackPrefsSchema.safeParse(input);
  if (!parsed.success) throw badRequest("Invalid playback preferences.");
  const row = await prisma.userPreference.upsert({
    where: { userId },
    create: { userId, playback: parsed.data },
    update: { playback: parsed.data },
    select: { updatedAt: true },
  });
  return { prefs: parsed.data, updatedAt: row.updatedAt.toISOString() };
}
