/**
 * Plex HLS transcode playlists list the WHOLE item in short segments and mark the requested start with
 * `#EXT-X-START:TIME-OFFSET` on a finished (`#EXT-X-ENDLIST`) playlist. hls.js honors that tag; ffmpeg's HLS
 * demuxer (libmpv) ignores it on a finished playlist and walks every segment from 0. Trimming the segments
 * before the offset makes the offset segment the first one any player sees.
 *
 * Anything unexpected returns `{ ok: false }` so the caller can hand the client Plex's own URL untouched.
 */

export type HlsTrimOptions = {
  /** Absolute URL of the media playlist on the client's Plex base; relative URIs resolve against it. */
  playlistUrl: string;
  /** Plex token appended to every resolved URI that lacks one. */
  token?: string;
};

export type HlsTrimResult =
  | { ok: true; playlist: string; offset: number; firstIndex: number; firstStart: number; segments: number }
  | { ok: false; reason: string };

export type HlsMasterResult = { ok: true; variantUrl: string; variantUri: string } | { ok: false; reason: string };

type Segment = { tags: string[]; duration: number; uri: string };

const UNSUPPORTED_TAGS = [
  "#EXT-X-DISCONTINUITY",
  "#EXT-X-BYTERANGE",
  "#EXT-X-KEY",
  "#EXT-X-GAP",
  "#EXT-X-PART",
  "#EXT-X-SKIP",
  "#EXT-X-PRELOAD-HINT",
];

/** Resolve a playlist URI against `base`. Only URIs on the base's own origin are accepted: the token is appended to
 *  them, so a playlist must never be able to point it (or the server's fetch) at another host. */
function resolveUri(uri: string, base: string, token?: string): string {
  const url = new URL(uri, base);
  if (url.origin !== new URL(base).origin) throw new Error("off-origin uri");
  if (token && !url.searchParams.has("X-Plex-Token")) url.searchParams.set("X-Plex-Token", token);
  return url.toString();
}

function splitLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim());
}

/** The single variant of a Plex master playlist: its URI as written, and resolved to an absolute URL. */
export function resolveMasterVariant(master: string, masterUrl: string, token?: string): HlsMasterResult {
  const lines = splitLines(master);
  if (lines[0] !== "#EXTM3U") return { ok: false, reason: "not an m3u8" };
  if (lines.some((l) => l.startsWith("#EXTINF"))) return { ok: false, reason: "not a master playlist" };
  const variants: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith("#EXT-X-STREAM-INF")) continue;
    const uri = lines.slice(i + 1).find((l) => l !== "" && !l.startsWith("#"));
    if (uri) variants.push(uri);
  }
  if (variants.length !== 1) return { ok: false, reason: `expected one variant, found ${variants.length}` };
  try {
    return { ok: true, variantUrl: resolveUri(variants[0]!, masterUrl, token), variantUri: variants[0]! };
  } catch {
    return { ok: false, reason: "bad variant uri" };
  }
}

/**
 * Drop the segments before `#EXT-X-START` and make every URI absolute. The cut is the first segment whose end
 * (by summed EXTINF) is past the offset; on Plex that is exactly the offset segment. `#EXT-X-START` is removed
 * (a kept value would point past the trimmed end for players that honor it) and MEDIA-SEQUENCE advances by the cut.
 */
export function trimHlsPlaylist(text: string, opts: HlsTrimOptions): HlsTrimResult {
  const lines = splitLines(text);
  if (lines[0] !== "#EXTM3U") return { ok: false, reason: "not an m3u8" };
  if (lines.some((l) => l.startsWith("#EXT-X-STREAM-INF"))) return { ok: false, reason: "master playlist" };
  if (!lines.includes("#EXT-X-ENDLIST")) return { ok: false, reason: "no EXT-X-ENDLIST" };
  const bad = lines.find((l) => UNSUPPORTED_TAGS.some((t) => l === t || l.startsWith(`${t}:`)));
  if (bad) return { ok: false, reason: `unsupported tag ${bad.split(":")[0]}` };

  const header: string[] = [];
  const segments: Segment[] = [];
  let offset: number | null = null;
  let mediaSequence = 0;
  let pending: string[] = [];
  let duration: number | null = null;
  let inSegments = false;

  for (const line of lines) {
    if (line === "" || line === "#EXTM3U" || line === "#EXT-X-ENDLIST") continue;
    if (line.startsWith("#EXT-X-START:")) {
      const m = /(?:^|[:,])TIME-OFFSET=(-?[0-9.]+)/.exec(line);
      const v = m ? Number(m[1]) : Number.NaN;
      if (!Number.isFinite(v)) return { ok: false, reason: "bad EXT-X-START" };
      offset = v;
      continue;
    }
    if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      const v = Number(line.slice("#EXT-X-MEDIA-SEQUENCE:".length));
      if (!Number.isInteger(v) || v < 0) return { ok: false, reason: "bad EXT-X-MEDIA-SEQUENCE" };
      mediaSequence = v;
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const v = Number.parseFloat(line.slice("#EXTINF:".length));
      if (!Number.isFinite(v) || v < 0 || duration !== null) return { ok: false, reason: "bad EXTINF" };
      duration = v;
      inSegments = true;
      pending.push(line);
      continue;
    }
    if (line.startsWith("#")) {
      if (line.startsWith("#EXT-X-MAP:")) {
        const m = /URI="([^"]+)"/.exec(line);
        if (!m) return { ok: false, reason: "bad EXT-X-MAP" };
        if (inSegments) return { ok: false, reason: "EXT-X-MAP between segments" };
        let abs: string;
        try {
          abs = resolveUri(m[1]!, opts.playlistUrl, opts.token);
        } catch {
          return { ok: false, reason: "bad EXT-X-MAP uri" };
        }
        header.push(line.replace(m[0], `URI="${abs}"`));
        continue;
      }
      if (inSegments) pending.push(line);
      else header.push(line);
      continue;
    }
    if (duration === null) return { ok: false, reason: "segment uri without EXTINF" };
    let uri: string;
    try {
      uri = resolveUri(line, opts.playlistUrl, opts.token);
    } catch {
      return { ok: false, reason: "bad segment uri" };
    }
    segments.push({ tags: pending, duration, uri });
    pending = [];
    duration = null;
  }

  if (duration !== null) return { ok: false, reason: "dangling EXTINF" };
  if (offset === null) return { ok: false, reason: "no EXT-X-START" };
  if (segments.length === 0) return { ok: false, reason: "no segments" };
  if (offset < 0) return { ok: false, reason: "negative EXT-X-START" };

  let start = 0;
  let cut = -1;
  const starts: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    starts.push(start);
    const end = start + segments[i]!.duration;
    if (cut < 0 && end > offset + 1e-6) cut = i;
    start = end;
  }
  if (cut < 0) return { ok: false, reason: "EXT-X-START past the end" };

  const out = ["#EXTM3U"];
  for (const h of header) out.push(h);
  out.push(`#EXT-X-MEDIA-SEQUENCE:${mediaSequence + cut}`);
  for (const seg of segments.slice(cut)) {
    for (const t of seg.tags) out.push(t);
    out.push(seg.uri);
  }
  out.push("#EXT-X-ENDLIST");
  return {
    ok: true,
    playlist: `${out.join("\n")}\n`,
    offset,
    firstIndex: cut,
    firstStart: starts[cut]!,
    segments: segments.length - cut,
  };
}
