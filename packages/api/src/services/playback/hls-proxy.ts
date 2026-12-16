import { randomBytes } from "node:crypto";

import { resolveMasterVariant, trimHlsPlaylist } from "../plex/hls-trim";

/**
 * Trimmed-playlist proxy for mpv clients (GitHub #68). Plex lists a transcode's WHOLE item from segment 0 and marks
 * the tune-in point with `#EXT-X-START`, which ffmpeg's HLS demuxer ignores on a finished playlist, so libmpv
 * walks every segment before the offset. For a client that opts in, /media registers a handle here and hands out
 * `/api/v1/hls/<handle>/start.m3u8`; the server fetches Plex's master + index over its own (LAN) connection and
 * serves the index with the pre-offset segments cut (see plex/hls-trim.ts). Only the playlist TEXT goes through
 * the server: every segment URI is absolute on the client's own Plex base, so video still flows Plex → client.
 *
 * Anything unexpected falls back to Plex's own URL on the client's base (a redirect) — exactly today's behavior.
 * An untrimmed playlist is never proxied. The handle is the only credential (mpv can't send our bearer), so it's
 * unguessable, expires, and is dropped when its transcode is stopped. In-memory: a single server instance.
 */

type Variant = { local: string; client: string; uri: string; master: string };

type HlsHandle = {
  session: string;
  /** The media source the transcode runs on: a stop only retires handles on the source it was authorized for. */
  sourceId: string;
  /** Plex's start.m3u8 on the server's own base (what the server fetches). */
  localMasterUrl: string;
  /** The same start.m3u8 on the client's resolved base (local/remote/relay) — the fallback target. */
  clientMasterUrl: string;
  token: string;
  expiresAt: number;
  /** The master, fetched once: Plex must not see a second start.m3u8 for the session. */
  variant?: Promise<Variant | null>;
};

export type HlsServe =
  | { kind: "playlist"; body: string }
  | { kind: "redirect"; url: string; reason: string }
  | { kind: "unknown" };

export const HLS_HANDLE_TTL_MS = 6 * 60 * 60_000;
const MAX_HANDLES = 1000;
const MASTER_TIMEOUT_MS = 20_000;
const INDEX_TIMEOUT_MS = 15_000;

const handles = new Map<string, HlsHandle>();

/** The client-relative URL of a handle's master playlist. */
export const hlsStartPath = (handle: string) => `/api/v1/hls/${handle}/start.m3u8`;

function sweep(now: number) {
  for (const [id, h] of handles) if (h.expiresAt <= now) handles.delete(id);
  while (handles.size >= MAX_HANDLES) handles.delete(handles.keys().next().value!);
}

/** Register a Plex HLS transcode for the trimmed-playlist routes; returns the unguessable handle. */
export function registerHlsHandle(entry: { session: string; sourceId: string; localMasterUrl: string; clientMasterUrl: string; token: string }): string {
  const now = Date.now();
  sweep(now);
  const id = randomBytes(24).toString("base64url");
  handles.set(id, { ...entry, expiresAt: now + HLS_HANDLE_TTL_MS });
  return id;
}

/** Drop every handle for a transcode session stopped on `sourceId`. */
export function forgetHlsSession(sourceId: string, session: string) {
  for (const [id, h] of handles) if (h.session === session && h.sourceId === sourceId) handles.delete(id);
}

function lookup(id: string): HlsHandle | null {
  const h = handles.get(id);
  if (!h) return null;
  if (h.expiresAt <= Date.now()) {
    handles.delete(id);
    return null;
  }
  return h;
}

async function fetchText(url: string, timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    // No redirects: the server only ever fetches the configured Plex origin (a 3xx is a non-200 → fallback).
    const res = await fetch(url, { redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status !== 200) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function loadVariant(h: HlsHandle): Promise<Variant | null> {
  if (!h.variant) {
    h.variant = (async () => {
      const master = await fetchText(h.localMasterUrl, MASTER_TIMEOUT_MS);
      if (master == null) return null;
      const local = resolveMasterVariant(master, h.localMasterUrl, h.token);
      const client = resolveMasterVariant(master, h.clientMasterUrl, h.token);
      if (!local.ok || !client.ok) return null;
      return { local: local.variantUrl, client: client.variantUrl, uri: local.variantUri, master };
    })();
    // A failed master isn't cached: a retry may still succeed (and falls back on its own if not).
    void h.variant.then((v) => {
      if (!v) h.variant = undefined;
    });
  }
  return h.variant;
}

const tag = (id: string) => id.slice(0, 6);

/** Plex's master with its single variant pointed at our trimmed index (relative, so any server prefix works). */
export async function hlsMaster(id: string): Promise<HlsServe> {
  const h = lookup(id);
  if (!h) return { kind: "unknown" };
  const v = await loadVariant(h);
  if (!lookup(id)) return { kind: "unknown" };
  if (!v) {
    console.warn(`[hls] ${tag(id)} ${h.session}: master unavailable → Plex URL`);
    return { kind: "redirect", url: h.clientMasterUrl, reason: "master unavailable" };
  }
  const body = v.master
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => (l.trim() === v.uri ? "index.m3u8" : l))
    .join("\n");
  return { kind: "playlist", body };
}

/** Plex's media playlist with the segments before the tune-in offset cut (or Plex's own URL on any surprise). */
export async function hlsIndex(id: string, signal?: AbortSignal): Promise<HlsServe> {
  const h = lookup(id);
  if (!h) return { kind: "unknown" };
  const v = await loadVariant(h);
  if (!lookup(id)) return { kind: "unknown" };
  if (!v) {
    console.warn(`[hls] ${tag(id)} ${h.session}: master unavailable → Plex URL`);
    return { kind: "redirect", url: h.clientMasterUrl, reason: "master unavailable" };
  }
  const fallback = (reason: string): HlsServe => {
    console.warn(`[hls] ${tag(id)} ${h.session}: ${reason} → Plex URL`);
    return { kind: "redirect", url: v.client, reason };
  };
  const text = await fetchText(v.local, INDEX_TIMEOUT_MS, signal);
  // Stopped or expired while Plex answered: a retired handle yields nothing, not even a fallback.
  if (!lookup(id)) return { kind: "unknown" };
  if (text == null) return fallback("index unavailable");
  const trimmed = trimHlsPlaylist(text, { playlistUrl: v.client, token: h.token });
  if (!trimmed.ok) return fallback(trimmed.reason);
  if (trimmed.firstIndex === 0) return fallback("nothing to trim");
  return { kind: "playlist", body: trimmed.playlist };
}

/** Whether an Accept-Encoding header accepts gzip (explicitly or via `*`) with a non-zero quality. */
export function acceptsGzip(header: string | undefined): boolean {
  let gzip: number | null = null;
  let any: number | null = null;
  for (const part of (header ?? "").split(",")) {
    const [name = "", ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const weight = q ? Number(q.slice(2)) : 1;
    if (name === "gzip" || name === "x-gzip") gzip = Number.isFinite(weight) ? weight : 0;
    else if (name === "*") any = Number.isFinite(weight) ? weight : 0;
  }
  return (gzip ?? any ?? 0) > 0;
}

/** Test-only: forget every handle. */
export function resetHlsHandles() {
  handles.clear();
}
