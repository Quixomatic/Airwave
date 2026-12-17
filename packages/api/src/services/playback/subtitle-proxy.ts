import { randomBytes } from "node:crypto";

/**
 * WebVTT sidecar subtitles for browser players (tv-web, the admin preview). A browser `<track>` only reads WebVTT,
 * and Plex serves a sidecar only in its native format (`/library/streams/{id}.srt`; `.vtt` is a 404) with no CORS
 * header. So /media registers a handle here and hands out `/api/v1/subtitles/<handle>.vtt`; the server fetches the
 * sidecar over its own (LAN) connection and serves it as WebVTT, converting SRT.
 *
 * The handle is the only credential, the same as the trimmed HLS playlists (hls-proxy.ts): it's unguessable, only
 * issued by /media after its access checks, names exactly one Plex file, and expires. In-memory: a single server.
 */

type SubtitleHandle = {
  /** The sidecar on the server's own Plex base, with the token (never sent to the client). */
  localUrl: string;
  format: "srt" | "vtt";
  expiresAt: number;
};

export type SubtitleServe = { kind: "vtt"; body: string } | { kind: "unknown" } | { kind: "unavailable" };

export const SUBTITLE_HANDLE_TTL_MS = 6 * 60 * 60_000;
const MAX_HANDLES = 1000;
const FETCH_TIMEOUT_MS = 15_000;
/** Far above any real subtitle file (a feature-length SRT is ~100 KB); guards the in-memory conversion. */
const MAX_BYTES = 8 * 1024 * 1024;

const handles = new Map<string, SubtitleHandle>();
/** The live handle per sidecar URL, so re-resolving the same program doesn't mint a new one each time. */
const byUrl = new Map<string, string>();

/** The client-relative URL of a handle's WebVTT file. */
export const subtitleVttPath = (handle: string) => `/api/v1/subtitles/${handle}.vtt`;

function drop(id: string) {
  const h = handles.get(id);
  if (h && byUrl.get(h.localUrl) === id) byUrl.delete(h.localUrl);
  handles.delete(id);
}

function sweep(now: number) {
  for (const [id, h] of handles) if (h.expiresAt <= now) drop(id);
  while (handles.size >= MAX_HANDLES) drop(handles.keys().next().value!);
}

/** Register a Plex sidecar for the WebVTT route; returns its unguessable handle. */
export function registerSubtitleHandle(entry: { localUrl: string; format: "srt" | "vtt" }): string {
  const now = Date.now();
  sweep(now);
  const existing = byUrl.get(entry.localUrl);
  const live = existing ? handles.get(existing) : undefined;
  if (existing && live) {
    live.expiresAt = now + SUBTITLE_HANDLE_TTL_MS;
    return existing;
  }
  const id = randomBytes(24).toString("base64url");
  handles.set(id, { ...entry, expiresAt: now + SUBTITLE_HANDLE_TTL_MS });
  byUrl.set(entry.localUrl, id);
  return id;
}

function lookup(id: string): SubtitleHandle | null {
  const h = handles.get(id);
  if (!h) return null;
  if (h.expiresAt <= Date.now()) {
    drop(id);
    return null;
  }
  return h;
}

/** The sidecar behind a handle, as WebVTT. */
export async function subtitleVtt(id: string, signal?: AbortSignal): Promise<SubtitleServe> {
  const h = lookup(id);
  if (!h) return { kind: "unknown" };
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let text: string;
  try {
    // No redirects: the server only ever fetches the configured Plex origin.
    const res = await fetch(h.localUrl, { redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status !== 200) return { kind: "unavailable" };
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return { kind: "unavailable" };
    text = await res.text();
  } catch {
    return { kind: "unavailable" };
  }
  if (text.length > MAX_BYTES) return { kind: "unavailable" };
  const body = h.format === "srt" ? srtToVtt(text) : normalizeVtt(text);
  return body == null ? { kind: "unavailable" } : { kind: "vtt", body };
}

const TIMESTAMP = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;

function vttTime(raw: string): string | null {
  const m = TIMESTAMP.exec(raw.trim());
  if (!m) return null;
  const [, h = "0", min, s, ms] = m;
  return `${h.padStart(2, "0")}:${min!.padStart(2, "0")}:${s!.padStart(2, "0")}.${ms!.padEnd(3, "0")}`;
}

/**
 * SubRip to WebVTT. Each block's timing line (the first with `-->`) is rewritten with WebVTT timestamps, dropping
 * SRT position coordinates; the cue number is dropped. Text keeps the tags both formats share (`<i>`, `<b>`, `<u>`)
 * and loses the ones WebVTT doesn't know (`<font>`, ASS `{\an8}` overrides). Malformed blocks are skipped.
 */
export function srtToVtt(srt: string): string {
  const blocks = srt
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/);
  const cues: string[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [from = "", to = ""] = lines[at]!.split("-->");
    const start = vttTime(from);
    const end = vttTime(to);
    if (!start || !end) continue;
    const text = lines
      .slice(at + 1)
      .map((l) =>
        l
          .replace(/\{\\[^}]*\}/g, "")
          .replace(/<\/?font\b[^>]*>/gi, "")
          .replace(/-->/g, "->")
          .trimEnd(),
      )
      .filter((l) => l.trim() !== "");
    if (text.length === 0) continue;
    cues.push(`${start} --> ${end}\n${text.join("\n")}`);
  }
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

/** A native WebVTT sidecar, passed through (null when it isn't WebVTT). */
function normalizeVtt(text: string): string | null {
  const body = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return /^WEBVTT(?:[ \t\n]|$)/.test(body) ? body : null;
}

/** Test-only: forget every handle. */
export function resetSubtitleHandles() {
  handles.clear();
  byUrl.clear();
}
