// Copied from apps/tv-native/src/features/watch/subtitle-delivery.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import type { SubtitleDelivery } from "@/lib/api";
import type { SubtitleRender } from "@/lib/subtitle-render-pref";

/** What mpv (with libass) renders: every embedded text and image format, and Plex's text sidecars. */
export const MPV_SUBTITLE_CAPS = ["embedded-text", "embedded-image", "sidecar-srt", "sidecar-ass", "sidecar-vtt"];

/**
 * The `subs` this player sends on /media: mpv's formats, or nothing (the server then burns the subtitle in, as
 * before) when the device setting says "always burn in" or the player can't draw subtitles over this program
 * (Android's `mediacodec_embed` video output: HDR programs, and SDR on the SoCs that use it for SDR too).
 */
export function subtitleCaps(render: SubtitleRender, drawsSubtitles: boolean): string[] | undefined {
  return render === "auto" && drawsSubtitles ? MPV_SUBTITLE_CAPS : undefined;
}

/**
 * The player's part of the server's instruction: select the file's track `sid` (an embedded track, or the sidecar
 * `file` loaded first). A burned-in subtitle, or none, needs nothing from the player: sid 0.
 */
export function subtitleForPlayer(sub: SubtitleDelivery | undefined): { sid: number; file: string | null } {
  if (sub?.delivery === "embedded" && sub.sid > 0) return { sid: sub.sid, file: null };
  if (sub?.delivery === "sidecar" && sub.sid > 0 && sub.url) return { sid: sub.sid, file: sub.url };
  return { sid: 0, file: null };
}
