import type { PrismaClient } from "@airwave/db";

import { getDeviceNativeCaps } from "../capabilities/native-caps";
import { notFound, preconditionFailed } from "../errors";
import { getPlaybackInfo, stopTranscode } from "../plex/client";
import { QUALITY_PRESETS, type ClientCaps } from "../plex/quality";
import type { AudioSelectCapability } from "../plex/audio";
import type { SubtitleCapability, SubtitlePreference } from "../plex/subtitles";
import { withDecryptedToken } from "../plex/token";
import { getChannelTimeline } from "../schedule/generate";
import { forgetHlsSession, hlsStartPath, registerHlsHandle } from "./hls-proxy";
import { registerSubtitleHandle, subtitleVttPath } from "./subtitle-proxy";

/**
 * Playback brokering — shared by the tRPC admin preview and the REST TV API.
 * Playback for ALL users uses the ADMIN's media-source connection (the token is
 * embedded in the returned URL); see `.docs/architecture.md` §10. Business logic
 * lives here so both transports stay thin. See [[thin-api-endpoints]].
 */

/** Resolve a channel to its (connected) media source + a client id for Plex calls. */
export async function resolveChannelSource(prisma: PrismaClient, channelId: string) {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: { mediaSource: true },
  });
  if (!channel) throw notFound("Channel not found.");
  if (!channel.mediaSource?.baseUrl) throw preconditionFailed("Source is not connected.");
  // Decrypt the owner token here — every consumer of this source (playback, stopTranscode, the
  // /img proxy) makes a Plex call with it. See services/plex/token.ts.
  const source = withDecryptedToken(channel.mediaSource);
  return { channel, source, clientId: source.clientIdentifier ?? "channelguide-server" };
}

/** Resolve a media source directly by id (decrypted token) — used by the public `/img/source` proxy so a
 * pre-save channel preview (create page, where there's no channel yet) can still fetch Plex artwork. Mirrors
 * `resolveChannelSource` but keyed on the source instead of a channel. */
export async function resolveMediaSource(prisma: PrismaClient, mediaSourceId: string) {
  const mediaSource = await prisma.mediaSource.findUnique({ where: { id: mediaSourceId } });
  if (!mediaSource) throw notFound("Source not found.");
  if (!mediaSource.baseUrl) throw preconditionFailed("Source is not connected.");
  return { source: withDecryptedToken(mediaSource) };
}

export type ResolveMediaOptions = {
  quality?: string;
  audioStreamId?: string;
  /** How the client selects an audio track itself on a direct play (the `audioSelect` query). See plex/audio.ts. */
  audioSelect?: readonly AudioSelectCapability[];
  /** The user's preferred audio languages (the `audioLangs` query), applied while no audio track is picked. */
  audioLangs?: readonly string[];
  subtitleStreamId?: string;
  /** Carry-over by language: what the last response's `subtitle` said was on (see PlaybackOptions.subtitleLang). */
  subtitleLang?: string;
  subtitleLabel?: string;
  subtitleForced?: boolean;
  /** What the client renders itself (the `subs` query): selected subtitles it can render ride along with a direct
   *  play instead of forcing a burn-in transcode. See plex/subtitles.ts. */
  subtitleCaps?: readonly SubtitleCapability[];
  /** The user's subtitle preference (the `subMode`/`subLangs`/`subSdh`/`audioLangs` query), applied while nothing is
   *  picked. See plex/subtitles.ts resolveSubtitlePreference. */
  subtitlePref?: SubtitlePreference;
  /** The client's canPlayType self-report — a fallback used only until the device
   * has run the capability diagnostic (canPlayType lies on TVs). */
  caps?: ClientCaps;
  /** The reporting device — if it has a MEASURED capability map, that overrides the
   * canPlayType guess and becomes the source of truth for the Plex profile. */
  deviceId?: string;
  /** Set by the client after a NATIVE attempt errored → force the hls.js/MSE path. */
  forceHls?: boolean;
  /** HLS transcode packaging: "mp4" (fMP4/CMAF, default — hls.js/MSE) or "mpegts" (Roku native HLS). */
  hlsContainer?: "mp4" | "mpegts";
  /** Which stored connection the CLIENT streams from — "local" (baseUrl), "remote" (WAN), or
   * "relay". The server always fetches Plex over baseUrl; this only picks the base stamped onto
   * the returned URL, for a TV that's away from home. A remote/relay with no stored URL falls
   * back to local. Default "local". See [[remote-playback]]. */
  connection?: "local" | "remote" | "relay";
  /** The client's request signal — aborts the Plex work if the client gave up (see PlaybackOptions.signal). */
  signal?: AbortSignal;
  /** An mpv client that opts in to the trimmed-playlist proxy (#68): an HLS transcode at a non-zero offset
   * comes back as a SERVER-RELATIVE `/api/v1/hls/<handle>/start.m3u8` the client resolves against its server
   * URL, instead of Plex's URL. See playback/hls-proxy.ts. */
  trimHls?: boolean;
};

/** Resolve a playable URL for one item at one offset (client-driven). */
export async function resolveMedia(
  prisma: PrismaClient,
  channelId: string,
  ratingKey: string,
  offsetSeconds: number,
  opts: ResolveMediaOptions = {},
) {
  const { source, clientId } = await resolveChannelSource(prisma, channelId);
  // Prefer the device's MEASURED native-decode map (from the onboarding diagnostic)
  // over its canPlayType self-report — measure, don't guess. See
  // capabilities/native-caps.ts + [[project-tv-playback-protocol]].
  const measured = opts.deviceId ? await getDeviceNativeCaps(prisma, opts.deviceId) : null;

  // Which base the CLIENT streams from. The server always fetches over baseUrl (LAN); a TV
  // that's off-network asks for "remote"/"relay". Fall back to local if that URL isn't stored.
  const requested = opts.connection ?? "local";
  const chosenUrl =
    requested === "remote" ? source.remoteUrl : requested === "relay" ? source.relayUrl : source.baseUrl;
  const clientBaseUrl = chosenUrl ?? source.baseUrl!;
  const connection: "local" | "remote" | "relay" = chosenUrl ? requested : "local";

  const info = await getPlaybackInfo(
    source.baseUrl!,
    source.token,
    clientId,
    ratingKey,
    offsetSeconds,
    {
      quality: opts.quality,
      audioStreamId: opts.audioStreamId,
      audioSelect: opts.audioSelect,
      audioLangs: opts.audioLangs,
      subtitleStreamId: opts.subtitleStreamId,
      subtitleLang: opts.subtitleLang,
      subtitleLabel: opts.subtitleLabel,
      subtitleForced: opts.subtitleForced,
      subtitleCaps: opts.subtitleCaps,
      // A browser can't load Plex's sidecar (native format only, no CORS): this server fetches it over baseUrl and
      // serves it as WebVTT behind a handle (playback/subtitle-proxy.ts).
      subtitleVttUrl: (path, format) =>
        subtitleVttPath(
          registerSubtitleHandle({
            localUrl: `${source.baseUrl}${path}?encoding=utf-8&X-Plex-Token=${encodeURIComponent(source.token)}`,
            format,
          }),
        ),
      subtitlePref: opts.subtitlePref,
      caps: measured ?? opts.caps,
      forceHls: opts.forceHls,
      hlsContainer: opts.hlsContainer,
      clientBaseUrl,
      signal: opts.signal,
    },
  );
  if (!info) throw notFound("No playable media part.");

  // Color/HDR metadata captured at sync onto MediaItem.guide.
  //  - `hdr`: the program's dynamic range (defacto-correct from the video stream's colorTrc/DOVI;
  //    "HDR10" | "Dolby Vision" | "HLG", else null for SDR). The Android mpv core reads this at LOAD
  //    to pick the VO UP FRONT (mediacodec_embed for HDR, gpu-next for SDR) — no first-frame probe,
  //    no mid-stream re-open. See .plans/android-hdr-vo-predetect.md.
  //  - `dovi`: Dolby Vision profile/level, so the native player CAN switch the Apple TV into DV mode
  //    (dvh1 display criteria) — that consumer is a later, tvOS-only step. See .plans/tv-native.md §11.
  const item = await prisma.mediaItem.findUnique({
    where: { mediaSourceId_ratingKey: { mediaSourceId: source.id, ratingKey } },
    select: { guide: true },
  });
  const guide = item?.guide as {
    hdr?: "HDR10" | "Dolby Vision" | "HLG" | null;
    dovi?: { profile: number; level?: number; blCompatId?: number };
  } | null;
  const hdr = guide?.hdr ?? null;
  const dovi = guide?.dovi;

  // Opted-in mpv clients get the trimmed-playlist proxy for an HLS transcode that doesn't start at 0. The server
  // fetches Plex over baseUrl, so the handle keeps that master alongside the client's (the fallback target).
  let url = info.url;
  if (opts.trimHls && info.mode === "hls" && info.session && Math.floor(offsetSeconds) > 0 && info.url.startsWith(clientBaseUrl)) {
    const handle = registerHlsHandle({
      session: info.session,
      sourceId: source.id,
      localMasterUrl: `${source.baseUrl}${info.url.slice(clientBaseUrl.length)}`,
      clientMasterUrl: info.url,
      token: source.token,
    });
    url = hlsStartPath(handle);
  }

  return {
    ...info,
    url,
    offsetSeconds,
    connection,
    capsSource: measured ? "measured" : opts.caps ? "reported" : "default",
    hdr,
    ...(dovi ? { dovi } : {}),
  };
}

/** Stop a Plex transcode session (client calls on program change / teardown). */
export async function stopChannelTranscode(
  prisma: PrismaClient,
  channelId: string,
  session: string,
) {
  const { source, clientId } = await resolveChannelSource(prisma, channelId);
  forgetHlsSession(source.id, session);
  await stopTranscode(source.baseUrl!, source.token, clientId, session);
  return { ok: true as const };
}

/** A window of the channel timeline (past → future) for the client state machine. */
export async function getTimelineWindow(
  prisma: PrismaClient,
  channelId: string,
  backMinutes: number,
  forwardMinutes: number,
) {
  const now = new Date();
  const from = new Date(now.getTime() - backMinutes * 60_000);
  const to = new Date(now.getTime() + forwardMinutes * 60_000);
  const slots = await getChannelTimeline(prisma, channelId, from, to);
  return { serverTime: now, slots };
}

/** The Plex-style quality ladder for the player's quality selector. */
export function qualityList() {
  return QUALITY_PRESETS.map((q) => ({ id: q.id, label: q.label }));
}
