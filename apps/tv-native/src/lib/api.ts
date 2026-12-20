import { getServerUrl, getToken } from "./auth";
import { withTimeout } from "./fetch-timeout";
import { getNetwork } from "./plex-connection";

/**
 * Thin client for Airwave's REST surface — the same `/api/v1` (bearer) + custom Plex
 * device-link flow (`/api/tv/auth/plex/*`) that tv-web talks to. Ported from tv-web's `lib/api.ts`;
 * `fetch` is a global in React Native, so the request shape is identical — only the base URL + token
 * come from the native session store instead of localStorage.
 *
 * Screen-specific types (guide grid, media, packages) get ported here as each screen lands, so the
 * client grows exactly with what's wired up rather than all at once.
 */

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const token = getToken();
  const run = async (signal?: AbortSignal) => {
    const res = await fetch(`${getServerUrl()}${path}`, {
      ...init,
      ...(signal ? { signal } : {}),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`);
    }
    return (await res.json()) as T;
  };
  return timeoutMs ? withTimeout(timeoutMs, run, init.signal) : run();
}

/** Budget for resolving a program's stream URL. The player's program change waits on it (and blocks further
 *  changes meanwhile), so a hung server must fail it instead of freezing the channel. */
const MEDIA_TIMEOUT_MS = 15_000;

/** Validate a candidate server address during onboarding (mirrors tv-web's setup check). */
export async function checkHealth(baseUrl: string): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: ctrl.signal });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return !!body?.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** A Plex artwork path via the server's public image proxy. Null when there's no path. */
export function imageUrl(channelId: string, path?: string | null, w?: number): string | null {
  if (!path) return null;
  const p = new URLSearchParams({ path });
  if (w) p.set("w", String(w));
  return `${getServerUrl()}/img/${channelId}?${p.toString()}`;
}

// --- Custom Plex device-link login (server flow, /api/tv/auth/plex/*) ---------

export type PlexStart = { pinId: number; code: string; verificationUrl: string; expiresIn: number };
export type PlexPoll =
  | { status: "pending" }
  | { status: "expired" }
  | { status: "unregistered"; email: string }
  | { status: "ok"; token: string; user: { id: string; name: string | null; email: string; role: string | null } };

export const plexLink = {
  start: () => request<PlexStart>("/api/tv/auth/plex/start", { method: "POST", body: "{}" }),
  poll: (pinId: number) =>
    request<PlexPoll>("/api/tv/auth/plex/poll", { method: "POST", body: JSON.stringify({ pinId }) }),
};

/** A capability-matrix test clip (the diagnostic plays each and records whether it decodes). */
export type CapTest = {
  id: string;
  category: string;
  container: string;
  video: string;
  audio: string;
  feature: string | null;
  subtitle: string | null;
  diagnostic: string;
  realSample: boolean;
  manual: Array<"audio" | "hdr" | "subtitle">;
  url: string;
};

// --- REST guide API (/api/v1, bearer) — ported from tv-web ---------------------

/** A channel package (the guide sidebar's filter list). */
export type Package = {
  id: string;
  key: string;
  name: string;
  icon: string | null;
  tint: string | null;
  channelCount: number;
};

export type GuideChannel = {
  id: string;
  number: number;
  name: string;
  callsign: string | null;
  icon: string | null;
  tint: string | null;
  package: { id: string; key: string; icon: string | null; tint: string | null; name: string } | null;
};

/** Full denormalized guide metadata (mirrors the server's GuideMeta) — ported from tv-web. */
export type GuideMeta = {
  title: string;
  type?: string;
  year?: number;
  contentRating?: string;
  summary?: string;
  tagline?: string;
  studio?: string;
  directors?: string[];
  genres?: string[];
  cast?: string[];
  audienceRating?: number;
  criticRating?: number;
  durationMs?: number;
  thumb?: string;
  art?: string;
  addedAt?: string;
  resolution?: string;
  audioChannels?: number;
  hdr?: string; // "HDR10" | "Dolby Vision" | "HLG" when HDR, else undefined
  dynamicAudio?: string; // "Atmos" | "DTS:X", else undefined
  videoCodec?: string;
  showTitle?: string;
  showRatingKey?: string;
  season?: number;
  episode?: number;
};

export type GuideGridProgram = {
  id: string;
  ratingKey: string | null;
  startsAt: string;
  durationSeconds: number;
  guide: GuideMeta;
};

export type GuideGridChannel = GuideChannel & { programs: GuideGridProgram[] };

export type GuideGrid = {
  serverTime: string;
  windowMinutes: number;
  channels: GuideGridChannel[];
};

export type TimelineSlot = {
  id: string;
  kind: "PROGRAM" | "BUMPER";
  ratingKey: string | null;
  startsAt: string;
  durationSeconds: number;
  guide: GuideMeta;
};
export type Timeline = { serverTime: string; slots: TimelineSlot[] };

export type Track = { id: string; lang: string; label: string; codec?: string; forced?: boolean; external?: boolean; image?: boolean };
/** When subtitles come on by themselves (resolved by the server at /media). */
export type SubtitleMode = "off" | "on" | "forced-only" | "auto";
/** The user's playback language preferences, as the server stores them (per user). */
export type PlaybackPrefs = { subtitleMode: SubtitleMode; subtitleLangs: string[]; preferSdh: boolean; audioLangs: string[] };


/** The server's instruction for the selected subtitle: select the file's track `sid`, load the sidecar at `url`
 *  (it becomes track `sid`), or nothing to do because Plex burned it into the video. `lang`/`label`/`forced` are
 *  echoed on the next /media so the choice carries to the next program; `streamId` is what the picker shows as on. */
export type SubtitleDelivery = { streamId: string; codec: string; lang: string; label: string; forced?: boolean } & (
  | { delivery: "embedded"; sid: number; ffIndex: number }
  | { delivery: "sidecar"; format: "srt" | "ass" | "vtt"; url: string; sid: number }
  | { delivery: "burn" }
);

export type MediaInfo = {
  mode: "direct" | "http" | "hls";
  url: string;
  session: string | null;
  offsetSeconds: number;
  capsSource?: "measured" | "reported" | "default";
  connection?: "local" | "remote" | "relay";
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  audioTracks: Track[];
  subtitleTracks: Track[];
  /** How the selected subtitle is delivered. Absent from an older server (it always burns). */
  subtitle?: SubtitleDelivery;
  /** The audio track the server chose (a pick, a preferred language, or a decodable companion) and how it plays:
   *  `aid` is the track mpv selects on a direct play. Absent when the file plays its own default, or from an older server. */
  audio?: {
    streamId: string;
    lang: string;
    label: string;
    codec: string;
    source: "pick" | "preference" | "companion";
    delivery: "direct" | "transcode";
    aid?: number;
  };
  decision?: { videoDecision?: string; audioDecision?: string; videoCodec?: string; audioCodec?: string; container?: string };
  /** The program's dynamic range (server-derived from the video stream's colorTrc/DOVI → MediaItem.guide.hdr):
   *  "HDR10" | "Dolby Vision" | "HLG" when HDR, else undefined. The Android player uses this to pick the mpv VO
   *  up front at load (HDR → mediacodec_embed). See .plans/android-hdr-vo-predetect.md. */
  hdr?: string;
  /** Dolby Vision metadata (captured from Plex). Plumbed to the client but NOT yet consumed — the
   *  native DV-mode switch (dvh1 display criteria on tvOS) is a deferred step. See .plans/tv-native.md §11. */
  dovi?: { profile: number; level?: number; blCompatId?: number };
};

// --- Device capability overrides (Settings → Device) — ported from tv-web -------
export type CapKind = "video" | "audio" | "container";
export type CapTokenState = {
  token: string;
  label: string;
  measured: boolean; // the diagnostic credited native decode
  quirk: string | null; // a known-issue reason it's off by default
  override: boolean | null; // manual override (null = none)
  effective: boolean; // what playback actually uses
};
export type CapGroup = { kind: CapKind; tokens: CapTokenState[] };
export type PlaybackError = {
  channelName: string | null;
  title: string | null;
  mode: string | null;
  sourceContainer: string | null;
  sourceVideoCodec: string | null;
  sourceAudioCodec: string | null;
  error: string | null;
  outcome: string | null;
  createdAt: string;
};
export type DeviceCapView = {
  onboarded: boolean;
  hasOverrides: boolean;
  device: { model: string | null; osVersion: string | null; platform: string | null; screenWidth: number | null; screenHeight: number | null; hdr: boolean | null } | null;
  groups: CapGroup[];
  recentErrors: PlaybackError[];
};

/** Ambient bumper music (§7.14) — global settings + the enabled track pool (urls are server-relative). */
export type BumperMusic = {
  enabled: boolean;
  volume: number; // 0–100
  fadeInMs: number;
  fadeOutMs: number;
  tracks: { id: string; title: string; url: string }[];
};

export const api = {
  packages: () => request<{ packages: Package[] }>("/api/v1/packages"),

  /** Global bumper-music settings + enabled tracks — the client plays a random bed under each bumper. */
  bumperMusic: () => request<BumperMusic>("/api/v1/bumper-music"),

  timeline: (channelId: string, backMinutes = 360, forwardMinutes = 180) =>
    request<Timeline>(`/api/v1/channels/${channelId}/timeline?backMinutes=${backMinutes}&forwardMinutes=${forwardMinutes}`),

  /** Resolve a program to a playable URL. `deviceId` lets the server use this device's MEASURED
   *  capability profile (from the diagnostic); `forceHls` forces an HLS transcode (what AVPlayer /
   *  expo-video reliably plays on iPadOS until the diagnostic lands). */
  media: async (
    channelId: string,
    ratingKey: string,
    offsetSeconds: number,
    opts: {
      /** The user's language preferences. The server applies them while nothing is picked; an older one ignores them. */
      prefs?: { subMode: SubtitleMode; subLangs: string[]; subSdh: boolean; audioLangs: string[] };
      deviceId?: string;
      forceHls?: boolean;
      quality?: string;
      audioStreamId?: string;
      subtitleStreamId?: string;
      /** Carry-over: the last response's `subtitle.lang` / `subtitle.label`, echoed as-is. */
      subtitleLang?: string;
      subtitleLabel?: string;
      subtitleForced?: boolean;
      /** The subtitle formats this player renders itself (the server's `subs` contract). */
      subs?: string[];
      /** How this player selects an audio track itself on a direct play (the server's `audioSelect` contract). */
      audioSelect?: string[];
    } = {},
  ) => {
    const p = new URLSearchParams({ ratingKey, offsetSeconds: String(offsetSeconds) });
    if (opts.deviceId) p.set("deviceId", opts.deviceId);
    if (opts.forceHls) p.set("forceHls", "1");
    if (opts.quality && opts.quality !== "original") p.set("quality", opts.quality);
    if (opts.audioStreamId) p.set("audioStreamId", opts.audioStreamId);
    if (opts.subtitleStreamId) p.set("subtitleStreamId", opts.subtitleStreamId);
    if (opts.subtitleStreamId && opts.subtitleLang) {
      p.set("subtitleLang", opts.subtitleLang);
      if (opts.subtitleLabel) p.set("subtitleLabel", opts.subtitleLabel);
      if (opts.subtitleForced != null) p.set("subtitleForced", opts.subtitleForced ? "1" : "0");
    }
    if (opts.subs?.length) p.set("subs", opts.subs.join(","));
    if (opts.audioSelect?.length) p.set("audioSelect", opts.audioSelect.join(","));
    // Stream from the connection this device probed at launch (only when off-network — local is the
    // server default). The server maps this to the source's stored remote/relay URL.
    const net = getNetwork();
    if (net === "remote" || net === "relay") p.set("network", net);
    if (opts.prefs) {
      p.set("subMode", opts.prefs.subMode);
      if (opts.prefs.subLangs.length) p.set("subLangs", opts.prefs.subLangs.join(","));
      if (opts.prefs.subSdh) p.set("subSdh", "1");
      if (opts.prefs.audioLangs.length) p.set("audioLangs", opts.prefs.audioLangs.join(","));
    }
    // mpv walks Plex's whole-program HLS playlist from segment 0 (#68): ask for the server's trimmed playlist,
    // which comes back server-relative. An older server ignores the flag and returns Plex's URL as before.
    p.set("trimHls", "1");
    // Bind server-relative URLs to the server that issued them, even if the server changes while this is in flight.
    const server = getServerUrl();
    const info = await request<MediaInfo>(`/api/v1/channels/${channelId}/media?${p.toString()}`, {}, MEDIA_TIMEOUT_MS);
    const onServer = (url: string) => (url.startsWith("/") ? `${server}${url}` : url);
    // A WebVTT sidecar is served by the Airwave server too, so it comes back server-relative like the trimmed playlist.
    const sub = info.subtitle;
    return { ...info, url: onServer(info.url), ...(sub?.delivery === "sidecar" ? { subtitle: { ...sub, url: onServer(sub.url) } } : {}) };
  },

  qualities: () => request<{ qualities: { id: string; label: string }[] }>("/api/v1/qualities"),

  /** This user's playback language preferences (`prefs: null` until first saved). */
  playbackPrefs: () => request<{ prefs: PlaybackPrefs | null; updatedAt: string | null }>("/api/v1/prefs/playback"),

  setPlaybackPrefs: (prefs: PlaybackPrefs) =>
    request<{ prefs: PlaybackPrefs; updatedAt: string }>("/api/v1/prefs/playback", { method: "POST", body: JSON.stringify(prefs) }),

  stop: (channelId: string, session: string) =>
    request<{ ok: true }>(`/api/v1/channels/${channelId}/stop`, { method: "POST", body: JSON.stringify({ session }) }),

  heartbeat: (body: { channelId: string; state: "program" | "bumper" | "off"; deviceId?: string; playbackState?: "playing" | "paused" | "buffering" | "idle"; ratingKey?: string | null; title?: string | null; delaySeconds?: number; positionAt?: string | null; transcodeSession?: string | null }) =>
    request<unknown>("/api/v1/sessions/heartbeat", { method: "POST", body: JSON.stringify(body) }),

  endSession: (deviceId?: string) => request<unknown>("/api/v1/sessions/end", { method: "POST", body: JSON.stringify({ deviceId }) }),

  /** One PlaybackLog row per program load: what the server decided (mode/codecs/connection) + the
   *  real on-device outcome (playing/not_decoding/error + decoded dims). Powers the play-log readout. */
  logPlayback: (data: Record<string, unknown>) => request<{ ok: true; id: string }>("/api/v1/playback/log", { method: "POST", body: JSON.stringify(data) }),

  reportDevice: (report: unknown) => request<{ ok: true; id: string }>("/api/v1/devices/report", { method: "POST", body: JSON.stringify(report) }),

  capsManifest: () => request<{ tests: CapTest[] }>("/api/v1/caps/manifest"),
  capsResult: (data: Record<string, unknown>) => request<{ ok: true }>("/api/v1/caps/result", { method: "POST", body: JSON.stringify(data) }),
  favorites: () => request<{ channelIds: string[] }>("/api/v1/favorites"),
  setFavorite: (channelId: string, favorite: boolean) =>
    request<{ channelId: string; favorited: boolean }>("/api/v1/favorites", {
      method: "POST",
      body: JSON.stringify({ channelId, favorite }),
    }),
  recents: () => request<{ channelIds: string[] }>("/api/v1/recents"),
  guide: (forwardMinutes = 180) => request<GuideGrid>(`/api/v1/guide?forwardMinutes=${forwardMinutes}`),

  /** The Device settings breakdown: measured / quirk / override / effective per codec + recent errors. */
  deviceCaps: (deviceId: string) => request<DeviceCapView>(`/api/v1/device/caps?deviceId=${encodeURIComponent(deviceId)}`),
  /** Set (or clear, when value=null) one codec's override for this device. */
  setDeviceCap: (deviceId: string, kind: CapKind, token: string, value: boolean | null) =>
    request<{ overrides: unknown }>("/api/v1/device/caps", { method: "POST", body: JSON.stringify({ deviceId, kind, token, value }) }),
  /** Clear all overrides — revert to exactly what the diagnostic found. */
  resetDeviceCaps: (deviceId: string) =>
    request<{ ok: true }>("/api/v1/device/caps/reset", { method: "POST", body: JSON.stringify({ deviceId }) }),
};
