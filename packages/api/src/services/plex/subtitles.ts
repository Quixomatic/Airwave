/**
 * Subtitle delivery: one server-side decision about HOW a selected subtitle reaches the screen.
 *
 * Every client selects a subtitle the same way (`subtitleStreamId` on /media) and declares once, with `subs`,
 * what it can render itself. The server answers with an instruction the client only has to carry out:
 *  - `embedded`: the subtitle is a track inside the file the client already plays; select mpv `sid`.
 *  - `sidecar`: an external subtitle file the client loads next to the video (`url`, in `format`).
 *  - `burn`: Plex paints it into a transcoded video (the fallback that renders everywhere).
 * A client that declares nothing gets `burn`, which is exactly the pre-contract behavior.
 */

import { languageValue, pickTrackByLanguage } from "./language";

/** What a client can render itself, as sent in the comma-separated `subs` query parameter. Unknown tokens are
 *  ignored so newer clients keep working against this server. */
export type SubtitleCapability = "embedded-text" | "embedded-image" | "sidecar-srt" | "sidecar-ass" | "sidecar-vtt";

const KNOWN_CAPABILITIES = new Set<SubtitleCapability>([
  "embedded-text",
  "embedded-image",
  "sidecar-srt",
  "sidecar-ass",
  "sidecar-vtt",
]);

export function parseSubtitleCapabilities(raw: string | null | undefined): SubtitleCapability[] {
  if (!raw) return [];
  const out = new Set<SubtitleCapability>();
  for (const token of raw.split(",")) {
    const t = token.trim().toLowerCase() as SubtitleCapability;
    if (KNOWN_CAPABILITIES.has(t)) out.add(t);
  }
  return [...out];
}

/** The subset of a Plex `Stream` this module reads. */
export type PlexSubtitleStream = {
  id?: number | string;
  streamType?: number;
  codec?: string;
  index?: number;
  key?: string;
  forced?: number | boolean;
  default?: number | boolean;
  embeddedInVideo?: number | string | boolean;
  languageCode?: string;
  languageTag?: string;
  language?: string;
};

/**
 * What a client asks to see: a subtitle stream id, plus (to carry a choice onto the next program, whose stream ids
 * all differ) the language and label of what the server last said was on.
 */
export type SubtitleRequest = { streamId?: string; lang?: string; label?: string; forced?: boolean };

/** A subtitle stream's language as the client should echo it: the tag (keeps a region), then the code, then the name. */
export const subtitleLanguage = (s: PlexSubtitleStream) => languageValue([s.languageTag, s.languageCode, s.language]);

/**
 * The subtitle stream to show for `request` on an item with subtitle `streams`, or undefined for none:
 *  1. the exact stream id, when it belongs to this item;
 *  2. else the best track in `request.lang` (see {@link pickTrackByLanguage}), `native` telling it which tracks
 *     the client renders itself;
 *  3. else none.
 * "off" or no stream id selects nothing.
 */
export function resolveSubtitleSelection<S extends PlexSubtitleStream>(
  streams: readonly S[],
  request: SubtitleRequest,
  opts: { label: (s: S) => string; native: (s: S) => boolean },
): S | undefined {
  if (!request.streamId || request.streamId === "off") return undefined;
  const exact = streams.find((s) => s.id != null && String(s.id) === request.streamId);
  if (exact) return exact;
  if (!request.lang) return undefined;
  // File order breaks the last tie, so sort by the demuxer index (sidecars, which have none, after).
  const fileOrder = [...streams].sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));
  const candidates = fileOrder.map((s) => ({
    stream: s,
    langs: [s.languageTag, s.languageCode, s.language],
    forced: truthy(s.forced),
    label: opts.label(s),
    native: opts.native(s),
  }));
  return pickTrackByLanguage(candidates, { lang: request.lang, label: request.label, forced: request.forced })?.stream;
}

const TEXT_CODECS = new Set(["srt", "subrip", "ass", "ssa", "mov_text", "tx3g", "webvtt", "vtt", "text", "smi"]);
const IMAGE_CODECS = new Set(["pgs", "hdmv_pgs_subtitle", "vobsub", "dvd_subtitle", "dvb_subtitle", "dvbsub"]);
const SIDECAR_FORMAT: Record<string, "srt" | "ass" | "vtt"> = {
  srt: "srt",
  subrip: "srt",
  ass: "ass",
  ssa: "ass",
  vtt: "vtt",
  webvtt: "vtt",
};

const truthy = (v: unknown) => v === true || v === 1 || v === "1";
const codecOf = (s: PlexSubtitleStream) => (s.codec ?? "").toLowerCase();

export const isImageSubtitle = (s: PlexSubtitleStream) => IMAGE_CODECS.has(codecOf(s));
export const isTextSubtitle = (s: PlexSubtitleStream) => TEXT_CODECS.has(codecOf(s));
/** A sidecar is an external file Plex serves at `Stream.key`; an embedded track has no key. */
export const isSidecarSubtitle = (s: PlexSubtitleStream) => !!s.key;
/** Closed captions carried inside the video stream (EIA-608/708): no demuxer track of their own. */
const isInVideoCaption = (s: PlexSubtitleStream) => truthy(s.embeddedInVideo);

/**
 * The file's own subtitle tracks in demuxer order: what a player opening the raw part lists as its subtitle
 * tracks 1..n. Sidecars and in-video captions are not tracks of the file. A stream without an `index` can't be
 * placed, so a file that has one is not mapped at all (null) rather than risk selecting the wrong track.
 */
export function embeddedSubtitleOrder(streams: PlexSubtitleStream[]): PlexSubtitleStream[] | null {
  const own = streams.filter((s) => s.streamType === 3 && !isSidecarSubtitle(s) && !isInVideoCaption(s));
  if (own.some((s) => typeof s.index !== "number")) return null;
  return [...own].sort((a, b) => (a.index as number) - (b.index as number));
}

export type SubtitleDelivery =
  | { delivery: "embedded"; streamId: string; codec: string; sid: number; ffIndex: number }
  | { delivery: "sidecar"; streamId: string; codec: string; format: "srt" | "ass" | "vtt"; url: string; sid: number }
  | { delivery: "burn"; streamId: string; codec: string };

/**
 * How `selected` reaches the screen when the raw file is DIRECT-PLAYED, or null when the client can't render it
 * itself (the caller then burns it in a transcode). `streams` is every stream of the part; `partUrl` builds an
 * absolute URL on the client's base with the token for a Plex path (the same way the direct-play URL is built).
 *
 * mpv numbers a file's subtitle tracks 1..n in demuxer order and appends each external file after them, so the
 * embedded `sid` is the track's position in {@link embeddedSubtitleOrder} and a sidecar loaded alone is n + 1.
 *
 * `sidecar-vtt` is WebVTT served by THIS server (`vttUrl`): Plex serves a sidecar only in its own format and with
 * no CORS header, so a browser can't load it from Plex. An SRT or WebVTT sidecar goes that way when the client
 * can't load the native file itself; without `vttUrl` it isn't offered.
 */
export function localSubtitleDelivery(
  selected: PlexSubtitleStream,
  streams: PlexSubtitleStream[],
  caps: readonly SubtitleCapability[],
  partUrl: (path: string, query: string) => string,
  vttUrl?: (sidecarPath: string, format: "srt" | "vtt") => string,
): SubtitleDelivery | null {
  if (caps.length === 0) return null;
  const streamId = selected.id != null ? String(selected.id) : "";
  if (!streamId) return null;
  const codec = codecOf(selected);
  const order = embeddedSubtitleOrder(streams);
  if (!order) return null;

  if (isSidecarSubtitle(selected)) {
    const format = SIDECAR_FORMAT[codec];
    if (!format) return null;
    // Plex serves a sidecar only in its own format (`.srt` works, `.vtt` of an srt is a 404).
    const path = `${selected.key}.${codec === "subrip" ? "srt" : codec}`;
    const sid = order.length + 1;
    if (format !== "vtt" && caps.includes(`sidecar-${format}`)) {
      return { delivery: "sidecar", streamId, codec, format, url: partUrl(path, "encoding=utf-8"), sid };
    }
    if (format === "ass" || !vttUrl || !caps.includes("sidecar-vtt")) return null;
    return { delivery: "sidecar", streamId, codec, format: "vtt", url: vttUrl(path, format), sid };
  }

  const position = order.indexOf(selected);
  if (position < 0) return null;
  const renderable = isImageSubtitle(selected)
    ? caps.includes("embedded-image")
    : isTextSubtitle(selected) && caps.includes("embedded-text");
  if (!renderable) return null;
  return { delivery: "embedded", streamId, codec, sid: position + 1, ffIndex: selected.index as number };
}
