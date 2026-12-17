/**
 * Audio track choice: which of an item's audio tracks plays, and how the client gets it.
 *
 * The viewer's explicit pick wins; else, for a client that can switch tracks on a direct play itself, the first of the
 * user's preferred languages the item has (never a commentary); else the file plays as before (Plex's default, or a
 * decodable companion when the default can't be decoded). A chosen track the client can decode stays on the direct
 * play and the server tells the client how to select it:
 *  - `aid`: mpv's audio track id, the track's 1-based position among the file's audio tracks in demuxer order;
 *  - `audioIndex`: the track's 0-based position among the tracks the client can decode, which is what a browser's
 *    `<video>.audioTracks` exposes (it hides the ones it can't decode).
 * Anything else is a transcode, with the track set through Plex's (transient) stream selection.
 */

import { languageRegion, sameLanguage } from "./language";

/** How a client selects an audio track itself on a direct play, as sent in the comma-separated `audioSelect` query
 *  parameter. Unknown tokens are ignored. A client that sends none never switches tracks itself: a pick transcodes and
 *  the language preference doesn't choose audio, exactly as before. */
export type AudioSelectCapability = "aid" | "index";

const KNOWN = new Set<AudioSelectCapability>(["aid", "index"]);

export function parseAudioSelect(raw: string | null | undefined): AudioSelectCapability[] {
  const out = new Set<AudioSelectCapability>();
  for (const token of (raw ?? "").split(",")) {
    const t = token.trim().toLowerCase() as AudioSelectCapability;
    if (KNOWN.has(t)) out.add(t);
  }
  return [...out];
}

/** The subset of a Plex audio `Stream` this module reads. */
export type PlexAudioStream = {
  id?: number | string;
  codec?: string;
  channels?: number;
  index?: number;
  title?: string;
  displayTitle?: string;
  extendedDisplayTitle?: string;
  languageTag?: string;
  languageCode?: string;
  language?: string;
};

/** A director's (or other) commentary track, by its title. */
export const isCommentaryAudio = (s: PlexAudioStream) =>
  /comment/i.test(`${s.title ?? ""} ${s.extendedDisplayTitle ?? ""} ${s.displayTitle ?? ""}`);

const languagesOf = (s: PlexAudioStream) => [s.languageTag, s.languageCode, s.language];

/**
 * The track the user's ranked `langs` choose, or undefined when the item has no non-commentary track in any of them.
 * Languages are tried in order and the first the item has wins. Within it: a track the client decodes (only when
 * `preferDecodable`, i.e. the item could otherwise direct-play), the same region (`pt-BR` over `pt-PT`), the file's
 * default track (`fallback`), more channels, then file order.
 */
export function resolveAudioPreference<S extends PlexAudioStream>(
  streams: readonly S[],
  langs: readonly string[],
  opts: { decodable: (s: S) => boolean; preferDecodable: boolean; fallback?: S },
): S | undefined {
  for (const lang of langs) {
    const region = languageRegion(lang);
    let best: { s: S; key: number[] } | undefined;
    for (const s of streams) {
      if (isCommentaryAudio(s) || !languagesOf(s).some((l) => sameLanguage(l, lang))) continue;
      const key = [
        opts.preferDecodable && opts.decodable(s) ? 1 : 0,
        region != null && languagesOf(s).some((l) => languageRegion(l) === region) ? 1 : 0,
        s === opts.fallback ? 1 : 0,
        s.channels ?? 0,
      ];
      if (!best || compareKeys(key, best.key) > 0) best = { s, key };
    }
    if (best) return best.s;
  }
  return undefined;
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

/**
 * The file's audio tracks in demuxer order: what a player opening the raw part lists as audio tracks 1..n. A stream
 * without an `index` can't be placed, so such a file is not mapped at all (null) rather than risk the wrong track.
 */
export function audioTrackOrder<S extends PlexAudioStream>(streams: readonly S[]): S[] | null {
  if (streams.some((s) => typeof s.index !== "number")) return null;
  return [...streams].sort((a, b) => (a.index as number) - (b.index as number));
}

/** How a client selects `chosen` on a direct play of the raw file. */
export type DirectAudioSelection = { audioIndex: number; aid?: number; ffIndex?: number };

/**
 * How a client with `caps` selects `chosen` itself on a direct play, or null when it can't (it can't decode the track,
 * declared no way to select one, or the file's tracks can't be mapped to mpv's numbering). `streams` is every audio
 * stream of the part, in Plex's order.
 */
export function directAudioSelection<S extends PlexAudioStream>(
  chosen: S,
  streams: readonly S[],
  decodable: (s: S) => boolean,
  caps: readonly AudioSelectCapability[],
): DirectAudioSelection | null {
  if (!decodable(chosen)) return null;
  const audioIndex = streams.filter(decodable).indexOf(chosen);
  if (audioIndex < 0) return null;
  if (caps.includes("aid")) {
    const position = audioTrackOrder(streams)?.indexOf(chosen) ?? -1;
    if (position >= 0) return { audioIndex, aid: position + 1, ffIndex: chosen.index };
  }
  return caps.includes("index") ? { audioIndex } : null;
}
