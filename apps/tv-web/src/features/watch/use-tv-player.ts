import { useQuery } from "@tanstack/react-query";
import Hls from "hls.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type GuideMeta, type MediaInfo, type SubtitleDelivery, type TimelineSlot } from "../../lib/api";
import { clientCaps, deviceId } from "../../lib/device";
import { getSubtitleCarry, getSubtitleRender, WEB_SUBTITLE_CAPS } from "../../lib/subtitle-pref";
import { playbackPrefsQuery } from "../../lib/playback-prefs";

/**
 * The TV channel-player state machine — a NET-NEW, REST + native-first sibling of the
 * admin's `use-channel-player.ts` (which is tRPC and stays untouched). It drives a
 * <video> off a single clock (`effectiveTime`) on the whole channel timeline: derive the
 * current slot + offset from real playback position, auto-roll at boundaries
 * (program → bumper card → next program), never seek past live, and — the point of this
 * rewrite — let you rewind OUT of the current program, through the bumper, into the
 * previous program (`goTo(anyTime)` maps it to `(ratingKey, offset)`). Emits a scrubber
 * view: full-current-program at live, a sliding multi-segment window once you rewind
 * before it. Native-first playback (direct → http → hls.js) + safety-catch preserved.
 */

type SlotEntry = { slot: TimelineSlot; startS: number; endS: number };

/** A slot rendered on the scrubber, already mapped to bar percentages. */
export type ScrubberSegment = {
  kind: "PROGRAM" | "BUMPER";
  leftPct: number;
  widthPct: number;
  current: boolean; // the focus (expanded) program
  fillPct: number; // accent fill (0–100 within this segment) up to the thumb
};
export type ScrubberView = {
  segments: ScrubberSegment[];
  thumbPct: number;
  livePct: number;
  liveVisible: boolean;
  slotPositionS: number; // position within the slot you're in
  atLive: boolean;
  behindS: number; // now − effectiveTime
};

/** How the current program is being delivered — surfaced (tucked away) in the player's Info view. */
export type Delivery = {
  mode: "direct" | "http" | "hls";
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  /** Plex's per-stream call: "copy" (remux/passthrough) vs "transcode" (re-encode). */
  videoDecision: string | null;
  audioDecision: string | null;
  /** When a direct-play uses a client-side audio-track switch (Avatar case), the chosen track's label. */
  directAudioLabel: string | null;
  /** Which Plex connection the server resolved this stream to (local / remote / relay) — the actual
   *  base the bytes come from, so a forced/off-network test can confirm it isn't silently local. */
  connection: "local" | "remote" | "relay" | null;
  /** The subtitle the server showed (null: none, or an older server that doesn't say). */
  subtitleStreamId?: string | null;
  /** The selected subtitle: a WebVTT <track> on the <video> ("native") or burned into a Plex transcode ("burn"). */
  subtitle?: { codec: string; how: "native" | "burn" } | null;
  /** The audio track the server chose (a pick, a preferred language, or a decodable companion), for the picker. */
  audio?: { streamId: string; source: "pick" | "preference" | "companion" } | null;
};

export type PlayerStatus = {
  loading: boolean;
  /** The <video> is waiting on data (initial load or a mid-stream rebuffer) — show a spinner. */
  buffering: boolean;
  state: "program" | "bumper" | "off" | "idle";
  guide: GuideMeta | null;
  paused: boolean;
  bumperRemaining: number | null;
  /** Position within the current bumper on the timeline, in seconds (null outside a bumper). Updates on DVR
   *  scrub, so an ambient bed can be DERIVED from it (seek + fade), not played on an independent timer. */
  bumperElapsed: number | null;
  /** The current bumper's full length in seconds (null outside a bumper). */
  bumperTotal: number | null;
  /** Stable key for the CURRENT bumper occurrence (its timeline start) — so a client can pick a deterministic
   *  track for it that survives scrubbing. Null outside a bumper. */
  bumperKey: string | null;
  canRestart: boolean;
  error: string | null;
  scrubber: ScrubberView | null;
  /** Delivery diagnostics for the current program (null during a bumper / when off). */
  delivery: Delivery | null;
};

type Current = {
  index: number;
  kind: "PROGRAM" | "BUMPER";
  startS: number;
  endS: number;
  ratingKey: string | null;
  guide: GuideMeta;
  mode?: MediaInfo["mode"];
  delivery?: Delivery;
  session?: string | null;
  paramsKey?: string;
  playStartOffset: number;
  playStartCurrentTime: number;
  baselineReady: boolean;
  retried: boolean; // native→hls safety-catch used for this load
};

export type PlayerOptions = { quality?: string; audioStreamId?: string; subtitleStreamId?: string };
export type PlayerTrack = { id: string; lang: string; label: string; forced?: boolean };

const LIVE_THRESHOLD = 5;
const HEARTBEAT_MS = 10_000;
// Scrubber layout: the program you're in is the EXPANDED middle; a fixed sliver of the
// timeline before it (prev-program tail + bumper) sits on the left, and a sliver of what's
// coming (bumper + next-program head) on the right — so at live the thumb never collides
// with the LIVE edge, and scrubbing moves the thumb through the wide middle (real motion).
const PEEK_L = 0.14; // left peek fraction of the bar
const PEEK_R = 0.14; // right peek fraction of the bar
const LOOKBACK_S = 6 * 60; // seconds of timeline compressed into the left peek
const LOOKAHEAD_S = 6 * 60; // seconds compressed into the right peek
const RESUME_KEY = "cg-tv-resume";
const RESUME_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const titleOf = (g?: GuideMeta | null): string =>
  !g ? "" : g.showTitle ? `${g.showTitle} — ${g.title}` : g.title;

// The native `<video>.audioTracks` (AudioTrackList) — not in TS's DOM lib (no desktop browser
// implemented it for years; webOS/Safari do), so we reach it through a cast.
type NativeAudioTrack = { id: string; label: string; language: string; enabled: boolean; kind?: string };
type NativeAudioTrackList = { length: number; [i: number]: NativeAudioTrack };
const nativeAudioTracks = (v: HTMLVideoElement): NativeAudioTrackList | undefined =>
  (v as unknown as { audioTracks?: NativeAudioTrackList }).audioTracks;
/** Whether this browser can switch a direct-played file's audio track (`<video>.audioTracks`): then the server keeps
 *  a picked or preferred track it can decode on the direct play (the `audioSelect=index` contract) instead of a transcode. */
const AUDIO_SELECT: string[] | undefined =
  typeof HTMLMediaElement !== "undefined" && "audioTracks" in HTMLMediaElement.prototype ? ["index"] : undefined;

/**
 * Ordered list of native audio-track indices to try on a direct-play whose file DEFAULT audio is
 * undecodable (TrueHD) but which carries a decodable companion (AC3). The server-named `audioIndex`
 * goes FIRST (its best guess), then every OTHER same-language track — because the C2 reorders/hides
 * tracks (proven: Avatar's 2 file streams surfaced as 1), so the file-order index isn't reliable.
 * The player enables the first, and on a decode error falls through to the next before dropping to
 * HLS. Falls back to all tracks if nothing matches the language. See [[project-tv-playback-protocol]].
 */
function directAudioCandidates(
  v: HTMLVideoElement,
  directAudio: NonNullable<MediaInfo["directAudio"]>,
): number[] {
  const list = nativeAudioTracks(v);
  const n = list?.length ?? 0;
  if (n === 0) return [];
  const lang2 = directAudio.lang.slice(0, 2).toLowerCase();
  const ordered: number[] = [];
  if (directAudio.audioIndex >= 0 && directAudio.audioIndex < n) ordered.push(directAudio.audioIndex);
  for (let i = 0; i < n; i++) {
    const l = (list![i]!.language || "").toLowerCase();
    if ((!lang2 || l.startsWith(lang2) || l === "") && !ordered.includes(i)) ordered.push(i);
  }
  if (ordered.length === 0) for (let i = 0; i < n; i++) ordered.push(i);
  return ordered;
}

/** Enable exactly one native audio track (disable the rest). */
function enableAudioTrack(v: HTMLVideoElement, index: number): void {
  const list = nativeAudioTracks(v);
  if (!list) return;
  for (let i = 0; i < list.length; i++) {
    try {
      list[i]!.enabled = i === index;
    } catch {
      /* some panels expose the list read-only before play */
    }
  }
}

/** A readout of what the panel exposed + which track we chose (attempt N), for PlaybackLog. */
function audioReadout(
  v: HTMLVideoElement,
  directAudio: NonNullable<MediaInfo["directAudio"]>,
  candidates: number[],
  chosen: number,
  attempt: number,
): Record<string, unknown> {
  const list = nativeAudioTracks(v);
  const n = list?.length ?? 0;
  const exposed: Array<Record<string, unknown>> = [];
  for (let i = 0; i < n; i++) {
    const t = list![i]!;
    exposed.push({ i, id: t.id, lang: t.language, label: t.label, enabled: t.enabled });
  }
  return { directAudio, exposedCount: n, exposed, candidates, chosen, attempt };
}

function resumePosition(channelId: string, earliestStartS: number, liveNow: number): number {
  try {
    const raw = localStorage.getItem(RESUME_KEY);
    if (!raw) return liveNow;
    const r = JSON.parse(raw) as { channelId?: string; positionAt?: number; atLiveEdge?: boolean; savedAt?: number };
    const posSec = (r.positionAt ?? 0) / 1000;
    const fresh = Date.now() - (r.savedAt ?? 0) < RESUME_MAX_AGE_MS;
    if (r.channelId === channelId && !r.atLiveEdge && fresh && posSec >= earliestStartS && posSec < liveNow) {
      return posSec;
    }
  } catch {
    /* ignore */
  }
  return liveNow;
}

export function useTvPlayer(channelId: string, options: PlayerOptions = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const paramsKey = `${options.quality ?? ""}|${options.audioStreamId ?? ""}|${options.subtitleStreamId ?? ""}`;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const paramsKeyRef = useRef(paramsKey);
  paramsKeyRef.current = paramsKey;

  const [tracks, setTracks] = useState<{ audio: PlayerTrack[]; subtitle: PlayerTrack[] }>({ audio: [], subtitle: [] });
  const [status, setStatus] = useState<PlayerStatus>({
    loading: true,
    buffering: false,
    state: "idle",
    guide: null,
    paused: false,
    bumperRemaining: null,
    bumperElapsed: null,
    bumperTotal: null,
    bumperKey: null,
    canRestart: false,
    error: null,
    scrubber: null,
    delivery: null,
  });

  const timeline = useQuery({
    queryKey: ["timeline", channelId],
    queryFn: () => api.timeline(channelId, 360, 180),
    refetchInterval: 120_000,
  });

  const clockOffsetRef = useRef(0);
  const slotsRef = useRef<SlotEntry[]>([]);
  const hlsRef = useRef<Hls | null>(null);
  const genRef = useRef(0);
  // The language and label of the subtitle the server last said was on, echoed on the next request so the next
  // program shows the same language (its stream ids all differ). Kept when a program lacks the language.
  const subCarryRef = useRef<{ lang: string; label: string; forced?: boolean } | null>(null);
  // A new pick (or Off) replaces the carried language with the picked track's own, so a pick made during a bumper
  // carries itself rather than the previous program's language.
  const subTracksRef = useRef(tracks.subtitle);
  subTracksRef.current = tracks.subtitle;
  useEffect(() => {
    const id = options.subtitleStreamId;
    const t = id && id !== "off" ? subTracksRef.current.find((x) => x.id === id) : undefined;
    subCarryRef.current = t ? { lang: t.lang, label: t.label, forced: t.forced } : null;
  }, [options.subtitleStreamId]);
  // The choice carries program to program within a channel; a new channel starts from the picked id alone.
  useEffect(() => {
    subCarryRef.current = null;
  }, [channelId]);

  const pausedRef = useRef(false);
  // Mirrors status.buffering so the heartbeat (an interval) can read it without re-subscribing.
  const bufferingRef = useRef(false);
  // The latest heartbeat closure — assigned each render so the once-mounted interval always runs current logic.
  const beatRef = useRef<() => void>(() => {});
  const bumperEffRef = useRef(0);
  const lastTickRef = useRef(Date.now());
  const currentRef = useRef<Current | null>(null);
  const transitioningRef = useRef(false);
  // Diagnostics: the context of the last program load, so we can record its real on-device
  // outcome to PlaybackLog (~6s after load, and immediately on a <video> error).
  const logCtxRef = useRef<{
    deviceId: string;
    channelId: string;
    ratingKey: string | null;
    title: string;
    mode: string;
    sourceContainer: string | null;
    sourceVideoCodec: string | null;
    sourceAudioCodec: string | null;
    decision: MediaInfo["decision"] | null;
    caps: unknown;
    connection: string | null;
  } | null>(null);
  // The audio-track readout from a direct-play + client-side track switch (what the panel
  // exposed + which we selected), merged into the next PlaybackLog row's `caps` JSON.
  const audioReadoutRef = useRef<Record<string, unknown> | null>(null);
  // Direct-play audio-switch cycling: which candidate track we're on + how many exist, so a
  // decode error can try the NEXT same-language track before dropping to HLS.
  const directAudioStateRef = useRef<{ attempt: number; count: number } | null>(null);

  const now = useCallback(() => (Date.now() + clockOffsetRef.current) / 1000, []);

  // The sidecar subtitle <track> on the <video> for the loaded program, and its blob URL to revoke.
  const subtitleTrackRef = useRef<{ el: HTMLTrackElement; blobUrl: string } | null>(null);

  const clearSubtitleTrack = useCallback(() => {
    const t = subtitleTrackRef.current;
    subtitleTrackRef.current = null;
    if (!t) return;
    t.el.remove();
    URL.revokeObjectURL(t.blobUrl);
  }, []);

  const stopMedia = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    clearSubtitleTrack();
    const v = videoRef.current;
    if (v) {
      v.removeAttribute("src");
      v.load();
    }
  }, [clearSubtitleTrack]);

  // Show a server-served WebVTT sidecar on the direct-played <video>. The text is fetched (the route is CORS-open
  // and the handle is its credential) and attached as a same-origin blob: a cross-origin <track> would need
  // `crossorigin` on the <video>, which would also make the raw Plex file load as CORS, and Plex sends no CORS.
  const attachSubtitle = useCallback(
    async (video: HTMLVideoElement, sub: Extract<SubtitleDelivery, { delivery: "sidecar" }>, stillCurrent: () => boolean) => {
      let vtt: string;
      try {
        vtt = await api.subtitleText(sub.url);
      } catch (err) {
        console.warn("[subtitles] sidecar unavailable:", err instanceof Error ? err.message : err);
        return;
      }
      if (!stillCurrent()) return;
      clearSubtitleTrack();
      const blobUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      const el = document.createElement("track");
      el.kind = "subtitles";
      el.label = sub.label;
      if (sub.lang && sub.lang !== "und") el.srclang = sub.lang;
      el.src = blobUrl;
      el.default = true;
      video.appendChild(el);
      el.track.mode = "showing";
      subtitleTrackRef.current = { el, blobUrl };
    },
    [clearSubtitleTrack],
  );

  const stopSession = useCallback(
    (session?: string | null) => {
      if (session) void api.stop(channelId, session).catch(() => {});
    },
    [channelId],
  );

  const tryPlay = useCallback((v: HTMLVideoElement) => {
    void v.play().catch(() => {});
  }, []);

  // Post one PlaybackLog row for the last-loaded program: what Plex decided + whether the
  // panel actually decoded it. `outcome` forced to "error" from the <video> error handler.
  const recordLog = useCallback((outcome?: "error", errorDetail?: string) => {
    const ctx = logCtxRef.current;
    if (!ctx) return;
    const v = videoRef.current;
    const decoded = (v?.videoWidth ?? 0) > 0;
    const caps = audioReadoutRef.current
      ? { ...(ctx.caps as Record<string, unknown>), audio: audioReadoutRef.current }
      : ctx.caps;
    void api
      .logPlayback({
        ...ctx,
        caps,
        outcome: outcome ?? (v?.error ? "error" : decoded ? "playing" : "not_decoding"),
        decodedWidth: v?.videoWidth ?? 0,
        decodedHeight: v?.videoHeight ?? 0,
        readyState: v?.readyState ?? 0,
        error: errorDetail ?? (v?.error ? `code ${v.error.code}` : null),
      })
      .catch(() => {});
  }, []);

  const goTo = useCallback(
    async (target: number, forceHls = false, audioCandidate = 0) => {
      const slots = slotsRef.current;
      if (slots.length === 0) return;
      if (transitioningRef.current) return;
      transitioningRef.current = true;
      try {
        const minT = slots[0]!.startS;
        const clamped = Math.min(now(), Math.max(minT, target));
        const entry = slots.find((s) => clamped >= s.startS && clamped < s.endS);
        const prevSession = currentRef.current?.session;

        if (!entry) {
          genRef.current++;
          stopSession(prevSession);
          stopMedia();
          currentRef.current = null;
          setStatus((s) => ({ ...s, loading: false, state: "off" }));
          return;
        }

        // No-op if already playing this exact program at ~this position + same params
        // (skip the guard on a forced hls retry so it actually re-resolves).
        const cur = currentRef.current;
        if (!forceHls && audioCandidate === 0 && entry.slot.kind === "PROGRAM" && entry.slot.ratingKey && cur?.kind === "PROGRAM") {
          const curEff = cur.baselineReady
            ? cur.startS + cur.playStartOffset + ((videoRef.current?.currentTime ?? cur.playStartCurrentTime) - cur.playStartCurrentTime)
            : cur.startS + cur.playStartOffset;
          if (cur.index === slots.indexOf(entry) && Math.abs(clamped - curEff) < 2 && cur.paramsKey === paramsKeyRef.current) return;
        }

        if (entry.slot.kind === "BUMPER" || !entry.slot.ratingKey) {
          genRef.current++;
          stopSession(prevSession);
          stopMedia();
          currentRef.current = {
            index: slots.indexOf(entry),
            kind: "BUMPER",
            startS: entry.startS,
            endS: entry.endS,
            ratingKey: null,
            guide: entry.slot.guide,
            playStartOffset: 0,
            playStartCurrentTime: 0,
            baselineReady: true,
            retried: false,
            session: null,
          };
          bumperEffRef.current = clamped;
          pausedRef.current = false;
          return;
        }

        const gen = ++genRef.current;
        const offset = Math.max(0, Math.floor(clamped - entry.startS));
        setStatus((s) => ({ ...s, loading: true, error: null, buffering: true }));
        const requestedSub = optionsRef.current.subtitleStreamId;
        let info: MediaInfo;
        try {
          info = await api.media(channelId, entry.slot.ratingKey, offset, {
            caps: clientCaps(),
            deviceId: deviceId(),
            forceHls,
            quality: optionsRef.current.quality,
            audioStreamId: optionsRef.current.audioStreamId,
            subtitleStreamId: optionsRef.current.subtitleStreamId,
            ...(getSubtitleCarry() && subCarryRef.current
              ? {
                  subtitleLang: subCarryRef.current.lang,
                  subtitleLabel: subCarryRef.current.label,
                  subtitleForced: subCarryRef.current.forced,
                }
              : {}),
            subs: getSubtitleRender() === "burn" ? undefined : WEB_SUBTITLE_CAPS,
            audioSelect: AUDIO_SELECT,
            prefs: playbackPrefsQuery(),
          });
        } catch (err) {
          if (gen !== genRef.current) return;
          setStatus((s) => ({ ...s, loading: false, error: err instanceof Error ? err.message : "Playback failed" }));
          return;
        }
        if (gen !== genRef.current) return;
        // Only a response to the current pick updates the carry (a newer pick already set its own).
        if (info.subtitle && optionsRef.current.subtitleStreamId === requestedSub) {
          subCarryRef.current = { lang: info.subtitle.lang, label: info.subtitle.label, forced: info.subtitle.forced };
        }

        if (prevSession && prevSession !== info.session) stopSession(prevSession);
        stopMedia();
        audioReadoutRef.current = null;
        directAudioStateRef.current = null;
        const video = videoRef.current;
        if (!video) return;
        currentRef.current = {
          index: slots.indexOf(entry),
          kind: "PROGRAM",
          startS: entry.startS,
          endS: entry.endS,
          ratingKey: entry.slot.ratingKey,
          guide: entry.slot.guide,
          mode: info.mode,
          delivery: {
            mode: info.mode,
            container: info.decision?.container ?? info.container ?? null,
            videoCodec: info.videoCodec ?? info.decision?.videoCodec ?? null,
            audioCodec: info.directAudio?.codec ?? info.audioCodec ?? info.decision?.audioCodec ?? null,
            videoDecision: info.decision?.videoDecision ?? null,
            audioDecision: info.decision?.audioDecision ?? null,
            directAudioLabel: info.directAudio?.label ?? null,
            connection: info.connection ?? null,
            subtitleStreamId: info.subtitle?.streamId ?? null,
            subtitle: info.subtitle ? { codec: info.subtitle.codec, how: info.subtitle.delivery === "burn" ? "burn" : "native" } : null,
            audio: info.audio ? { streamId: info.audio.streamId, source: info.audio.source } : null,
          },
          session: info.session,
          paramsKey: paramsKeyRef.current,
          playStartOffset: offset,
          playStartCurrentTime: 0,
          baselineReady: false,
          retried: forceHls,
        };
        pausedRef.current = false;
        setTracks({ audio: info.audioTracks, subtitle: info.subtitleTracks });

        const loadedCur = currentRef.current;
        video.addEventListener(
          "playing",
          () => {
            if (currentRef.current === loadedCur) {
              loadedCur.playStartCurrentTime = video.currentTime;
              loadedCur.baselineReady = true;
            }
          },
          { once: true },
        );

        if (info.mode === "hls" && Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            // Buffer as aggressively as the browser allows, so high-bitrate 4K HDR that's
            // *copied* into HLS (e.g. ~50 Mbps Avatar) can ride out Wi-Fi jitter. The hard
            // ceiling is the MSE SourceBuffer quota (~150 MB) — we can't exceed it, but we can
            // devote all of it to the FORWARD buffer:
            //  • maxBufferSize huge → hls.js's own cap never binds before the browser quota.
            //  • maxBufferLength long → target a big forward window (bytes/quota cap it first).
            //  • backBufferLength tiny → keep almost no history, freeing the quota for ahead.
            //  • maxBufferHole → tolerate small gaps instead of stalling to re-seek over them.
            maxBufferSize: 600 * 1000 * 1000,
            maxBufferLength: 60,
            backBufferLength: 10,
            maxBufferHole: 0.5,
            // Ride out a slow transcode start. Burning in a subtitle forces a Plex HLS transcode,
            // and Plex 503s `start.m3u8` for 30s+ while it spins up (worse on weak hardware like a
            // Pi — issue #56). hls.js already retries a 503 (it's 5xx, not in the no-retry 4xx/0 set),
            // but the shipped manifest policy only allows ONE error retry before it throws a fatal
            // `manifestLoadError` — so it quits before the transcode is ready. We keep every shipped
            // default (spread) and only widen the manifest + playlist error budget: more retries with
            // exponential backoff, ~50s total, so a slow start rides through to playback instead of
            // erroring. Purely additive: the happy path (manifest loads first try) is unchanged, a
            // genuinely dead stream still goes fatal once the budget is spent, and `fragLoadPolicy`
            // (mid-stream segments) is left on its already-tolerant defaults.
            manifestLoadPolicy: {
              default: {
                ...Hls.DefaultConfig.manifestLoadPolicy.default,
                maxLoadTimeMs: 30_000,
                timeoutRetry: {
                  ...Hls.DefaultConfig.manifestLoadPolicy.default.timeoutRetry!,
                  maxNumRetry: 4,
                },
                errorRetry: {
                  ...Hls.DefaultConfig.manifestLoadPolicy.default.errorRetry!,
                  maxNumRetry: 8,
                  retryDelayMs: 1_000,
                  maxRetryDelayMs: 8_000,
                  backoff: "exponential",
                },
              },
            },
            playlistLoadPolicy: {
              default: {
                ...Hls.DefaultConfig.playlistLoadPolicy.default,
                maxLoadTimeMs: 30_000,
                timeoutRetry: {
                  ...Hls.DefaultConfig.playlistLoadPolicy.default.timeoutRetry!,
                  maxNumRetry: 4,
                },
                errorRetry: {
                  ...Hls.DefaultConfig.playlistLoadPolicy.default.errorRetry!,
                  maxNumRetry: 8,
                  retryDelayMs: 1_000,
                  maxRetryDelayMs: 8_000,
                  backoff: "exponential",
                },
              },
            },
          });
          hlsRef.current = hls;
          hls.on(Hls.Events.ERROR, (_e, data) => {
            const d = String(data.details ?? "");
            // Capture audio/buffer hiccups (even non-fatal) so a mid-stream audio cutout lands
            // in PlaybackLog with the real reason instead of us guessing.
            if (/audio|buffer|append|stall/i.test(d)) recordLog("error", `hls ${d}${data.fatal ? " (fatal)" : ""}`);
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            setStatus((s) => ({ ...s, loading: false, error: `Stream error (${data.details})` }));
          });
          hls.loadSource(info.url);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => tryPlay(video));
        } else if (info.mode === "http") {
          // Progressive transcode — offset baked in server-side; play from 0.
          video.src = info.url;
          video.addEventListener("loadedmetadata", () => tryPlay(video), { once: true });
        } else {
          // direct (raw file) — seek to the offset; also native HLS (Safari) with offset baked.
          video.src = info.url;
          // A sidecar subtitle rides along with a direct play only (a transcode burns it in on the server).
          const sub = info.subtitle;
          if (info.mode === "direct" && sub?.delivery === "sidecar") {
            void attachSubtitle(video, sub, () => gen === genRef.current && currentRef.current === loadedCur);
          }
          video.addEventListener(
            "loadedmetadata",
            () => {
              if (info.mode === "direct" && offset > 0) video.currentTime = offset;
              // File default audio is undecodable but a decodable companion exists — select the
              // candidate for THIS attempt (the server names the first guess; on a decode error
              // the onError handler retries the next same-language candidate before HLS).
              if (info.directAudio) {
                const candidates = directAudioCandidates(video, info.directAudio);
                const chosen = candidates[Math.min(audioCandidate, Math.max(0, candidates.length - 1))] ?? 0;
                enableAudioTrack(video, chosen);
                directAudioStateRef.current = { attempt: audioCandidate, count: candidates.length };
                audioReadoutRef.current = audioReadout(video, info.directAudio, candidates, chosen, audioCandidate);
              }
              tryPlay(video);
            },
            { once: true },
          );
        }

        // Capture this load for PlaybackLog, then record the real outcome ~6s later (unless a
        // newer load supersedes it). A <video> error records immediately (error handler below).
        logCtxRef.current = {
          deviceId: deviceId(),
          channelId,
          ratingKey: entry.slot.ratingKey,
          title: titleOf(entry.slot.guide),
          mode: info.mode,
          sourceContainer: info.container ?? null,
          sourceVideoCodec: info.videoCodec ?? null,
          sourceAudioCodec: info.audioCodec ?? null,
          decision: info.decision ?? null,
          caps: { capsSource: info.capsSource },
          connection: info.connection ?? null,
        };
        window.setTimeout(() => {
          if (gen === genRef.current) recordLog();
        }, 6000);
      } finally {
        transitioningRef.current = false;
      }
    },
    [channelId, now, stopMedia, stopSession, tryPlay, recordLog, attachSubtitle],
  );

  const currentEffective = useCallback((): number => {
    const cur = currentRef.current;
    if (!cur) return now();
    if (cur.kind === "PROGRAM") {
      if (!cur.baselineReady) return cur.startS + cur.playStartOffset;
      const ct = videoRef.current?.currentTime ?? cur.playStartCurrentTime;
      return cur.startS + cur.playStartOffset + (ct - cur.playStartCurrentTime);
    }
    return bumperEffRef.current;
  }, [now]);

  // The scrubber's anchor program for a given time: the slot you're in, or (in a bumper) the nearest
  // PROGRAM (prev, else next). Extracted so the mouse-drag path can PIN it (hold the focus fixed during
  // a drag) and the click→time inverse can use the same anchor.
  const focusFor = useCallback((effective: number): SlotEntry | null => {
    const slots = slotsRef.current;
    const curIdx = slots.findIndex((s) => effective >= s.startS && effective < s.endS);
    const cur = curIdx >= 0 ? slots[curIdx]! : null;
    if (!cur) return null;
    if (cur.slot.kind !== "BUMPER") return cur;
    let j = curIdx - 1;
    while (j >= 0 && slots[j]!.slot.kind !== "PROGRAM") j--;
    if (j >= 0) return slots[j]!;
    let k = curIdx + 1;
    while (k < slots.length && slots[k]!.slot.kind !== "PROGRAM") k++;
    return k < slots.length ? slots[k]! : cur;
  }, []);

  // Build the scrubber view — the PROGRAM you're in is the expanded middle, flanked by a
  // fixed left peek (prev tail + bumper) and right peek (upcoming bumper + next head).
  // `focusOverride` PINS the anchor program (mouse drag) so the window doesn't re-center mid-drag;
  // omit it for the normal auto-anchored render.
  const buildScrubber = useCallback(
    (effective: number, nowS: number, focusOverride?: SlotEntry): ScrubberView => {
      const slots = slotsRef.current;
      const behindS = Math.max(0, nowS - effective);
      const atLive = behindS < LIVE_THRESHOLD;
      const curIdx = slots.findIndex((s) => effective >= s.startS && effective < s.endS);
      const cur = curIdx >= 0 ? slots[curIdx]! : null;
      const focus = focusOverride ?? focusFor(effective);
      if (!focus) {
        return { segments: [], thumbPct: 0, livePct: 100, liveVisible: false, slotPositionS: 0, atLive, behindS };
      }

      const fStart = focus.startS;
      const fEnd = focus.endS;
      const fDur = Math.max(1, fEnd - fStart);
      const peekStart = fStart - LOOKBACK_S;
      const peekEnd = fEnd + LOOKAHEAD_S;

      const mapT = (t: number): number => {
        let f: number;
        if (t < fStart) f = PEEK_L * (1 - Math.min(1, (fStart - t) / LOOKBACK_S));
        else if (t > fEnd) f = 1 - PEEK_R + Math.min(1, (t - fEnd) / LOOKAHEAD_S) * PEEK_R;
        else f = PEEK_L + ((t - fStart) / fDur) * (1 - PEEK_L - PEEK_R);
        return Math.min(100, Math.max(0, f * 100));
      };

      const thumbPct = mapT(effective);
      const liveVisible = nowS >= peekStart && nowS <= peekEnd;
      const livePct = liveVisible ? mapT(nowS) : 100;

      const segments: ScrubberSegment[] = [];
      for (const s of slots) {
        if (s.endS <= peekStart || s.startS >= peekEnd) continue;
        const l = mapT(Math.max(s.startS, peekStart));
        const r = mapT(Math.min(s.endS, peekEnd));
        const widthPct = Math.max(0, r - l);
        if (widthPct <= 0.05) continue;
        const isFocus = s === focus;
        const fillPct = isFocus && thumbPct > l ? Math.min(100, ((thumbPct - l) / Math.max(0.0001, widthPct)) * 100) : 0;
        segments.push({ kind: s.slot.kind, leftPct: l, widthPct, current: isFocus, fillPct });
      }
      return { segments, thumbPct, livePct, liveVisible, slotPositionS: effective - (cur ?? focus).startS, atLive, behindS };
    },
    [focusFor],
  );

  // Mouse-seek support: the pinned drag anchor, the DVR clamp, and the inverse of the scrubber's `mapT`
  // (bar fraction 0..1 → absolute time, against a given anchor program). See buildScrubber's mapT.
  const dragFocusRef = useRef<SlotEntry | null>(null);
  const clampToDvr = useCallback(
    (t: number) => Math.min(now(), Math.max(slotsRef.current[0]?.startS ?? now(), t)),
    [now],
  );
  const invMapT = useCallback((pct01: number, focus: SlotEntry): number => {
    const fStart = focus.startS;
    const fEnd = focus.endS;
    const fDur = Math.max(1, fEnd - fStart);
    const f = Math.min(1, Math.max(0, pct01));
    if (f <= PEEK_L) return fStart - LOOKBACK_S * (1 - f / PEEK_L);
    if (f >= 1 - PEEK_R) return fEnd + LOOKAHEAD_S * ((f - (1 - PEEK_R)) / PEEK_R);
    return fStart + fDur * ((f - PEEK_L) / (1 - PEEK_L - PEEK_R));
  }, []);

  // ── The tick: derive effectiveTime, roll at boundaries, publish status ──
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = now();
      const wallDt = (Date.now() - lastTickRef.current) / 1000;
      lastTickRef.current = Date.now();
      const cur = currentRef.current;
      if (!cur) return;

      let effective: number;
      if (cur.kind === "PROGRAM") {
        effective = currentEffective();
        if (effective >= cur.endS - 0.25) {
          void goTo(cur.endS);
          return;
        }
      } else {
        if (!pausedRef.current) bumperEffRef.current += wallDt;
        effective = bumperEffRef.current;
        if (effective >= cur.endS) {
          void goTo(cur.endS);
          return;
        }
      }

      const delay = Math.max(0, t - effective);
      try {
        localStorage.setItem(
          RESUME_KEY,
          JSON.stringify({ channelId, positionAt: Math.round(effective * 1000), atLiveEdge: delay < LIVE_THRESHOLD, savedAt: Date.now() }),
        );
      } catch {
        /* ignore */
      }

      const isBumperSlot = cur.kind === "BUMPER";
      const state = isBumperSlot ? "bumper" : "program";
      const bumperRemaining = isBumperSlot ? Math.max(0, Math.ceil(cur.endS - effective)) : null;
      // Timeline-derived bumper position, so an ambient bed can seek + fade with DVR scrubbing (not a timer).
      const bumperElapsed = isBumperSlot ? Math.max(0, effective - cur.startS) : null;
      const bumperTotal = isBumperSlot ? Math.max(0, cur.endS - cur.startS) : null;
      const bumperKey = isBumperSlot ? String(Math.round(cur.startS)) : null;
      setStatus((s) => ({
        ...s,
        loading: false,
        state,
        guide: cur.guide,
        paused: pausedRef.current,
        bumperRemaining,
        bumperElapsed,
        bumperTotal,
        bumperKey,
        canRestart: cur.kind === "PROGRAM",
        scrubber: buildScrubber(effective, t),
        delivery: cur.kind === "PROGRAM" ? cur.delivery ?? null : null,
      }));
    }, 500);
    return () => window.clearInterval(id);
  }, [now, goTo, currentEffective, buildScrubber, channelId]);

  // Build slots from the timeline; bootstrap at resume/live on first load.
  useEffect(() => {
    if (!timeline.data) return;
    clockOffsetRef.current = new Date(timeline.data.serverTime).getTime() - Date.now();
    slotsRef.current = timeline.data.slots.map((slot) => {
      const startS = new Date(slot.startsAt).getTime() / 1000;
      return { slot, startS, endS: startS + slot.durationSeconds };
    });
    if (currentRef.current === null && slotsRef.current.length > 0) {
      void goTo(resumePosition(channelId, slotsRef.current[0]!.startS, now()));
    }
  }, [timeline.data, goTo, now, channelId]);

  useEffect(() => {
    return () => {
      stopMedia();
      currentRef.current = null;
    };
  }, [stopMedia]);

  // Re-resolve the current program at the same spot on a quality/audio/subtitle change.
  useEffect(() => {
    if (currentRef.current?.kind === "PROGRAM") void goTo(currentEffective());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey]);

  // Keep bufferingRef in sync with status so the heartbeat can read the buffering state cheaply.
  useEffect(() => {
    bufferingRef.current = status.buffering;
  }, [status.buffering]);

  // The heartbeat body lives in a ref so the interval can mount ONCE and survive channel changes — tuning
  // updates the ref rather than tearing the effect (and the session) down. This matches the mpv clients
  // (tv-tauri/tv-native): one session per device that spans channel changes, so the server emits channel.tuned
  // on a switch instead of session.ended + session.started.
  beatRef.current = () => {
    const cur = currentRef.current;
    const eff = currentEffective();
    // The player's actual state (distinct from the schedule `state`): idle when nothing's loaded, buffering
    // while rebuffering, paused when the user paused, else playing.
    const playbackState = !cur ? "idle" : bufferingRef.current ? "buffering" : pausedRef.current ? "paused" : "playing";
    void api
      .heartbeat({
        channelId,
        deviceId: deviceId(),
        state: cur ? (cur.kind === "BUMPER" ? "bumper" : "program") : "off",
        playbackState,
        ratingKey: cur?.ratingKey ?? null,
        title: cur ? titleOf(cur.guide) : null,
        delaySeconds: Math.max(0, Math.round(now() - eff)),
        positionAt: new Date(eff * 1000).toISOString(),
        transcodeSession: cur?.session ?? null,
      })
      .catch(() => {});
  };

  // Heartbeat the session (~10s); end it only on real teardown (leaving the player), NOT on channel change.
  useEffect(() => {
    const id = window.setInterval(() => beatRef.current(), HEARTBEAT_MS);
    beatRef.current();
    return () => {
      window.clearInterval(id);
      void api.endSession(deviceId()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Roll over on a program's natural end; native-first safety-catch on a decode error.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnded = () => {
      const cur = currentRef.current;
      if (cur?.kind === "PROGRAM" && currentEffective() >= cur.endS - 2) void goTo(cur.endS);
    };
    const onError = () => {
      recordLog("error");
      const cur = currentRef.current;
      if (cur?.kind !== "PROGRAM" || cur.mode === "hls") return;
      // Direct-play + client audio switch: the C2 reorders/hides tracks, so the first pick may be
      // wrong (or the undecodable default choked the decoder). Try the NEXT same-language candidate
      // track before giving up — only when all candidates are exhausted do we drop to HLS.
      const das = directAudioStateRef.current;
      if (das && das.attempt + 1 < das.count) {
        void goTo(currentEffective(), false, das.attempt + 1);
        return;
      }
      if (!cur.retried) void goTo(currentEffective(), true); // all candidates failed → force hls.js
    };
    // Buffering feedback + play/pause state, driven off the NATIVE video events so ANY pause source (remote,
    // native controls, togglePause, programmatic) is caught. Each real transition fires an immediate heartbeat
    // so playback.paused/resumed/started land in ~ms.
    const onWaiting = () => setStatus((s) => (s.buffering ? s : { ...s, buffering: true }));
    const onCanplay = () => setStatus((s) => (s.buffering ? { ...s, buffering: false } : s));
    const onPlaying = () => {
      pausedRef.current = false;
      setStatus((s) => (s.buffering || s.paused ? { ...s, buffering: false, paused: false } : s));
      beatRef.current();
    };
    const onPause = () => {
      pausedRef.current = true;
      setStatus((s) => (s.paused ? s : { ...s, paused: true }));
      beatRef.current();
    };
    video.addEventListener("ended", onEnded);
    video.addEventListener("error", onError);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("stalled", onWaiting);
    video.addEventListener("canplay", onCanplay);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("pause", onPause);
    return () => {
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("stalled", onWaiting);
      video.removeEventListener("canplay", onCanplay);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("pause", onPause);
    };
  }, [goTo, currentEffective, recordLog]);

  const controls = useMemo(
    () => ({
      togglePause: () => {
        const cur = currentRef.current;
        if (cur?.kind === "PROGRAM") {
          const v = videoRef.current;
          if (!v) return;
          // Just drive the video; the native "pause"/"playing" listeners own pausedRef + status + the immediate
          // heartbeat, so any pause source (remote, native controls, here) is handled the same way.
          if (v.paused) tryPlay(v);
          else v.pause();
        } else {
          // Bumper: no video element to emit events, so toggle + beat manually.
          pausedRef.current = !pausedRef.current;
          setStatus((s) => ({ ...s, paused: pausedRef.current }));
          beatRef.current();
        }
      },
      jumpToLive: () => void goTo(now()),
      seekBy: (seconds: number) => void goTo(currentEffective() + seconds),
      // Absolute seek (used by the debounced scrubber's single commit) — same agnostic goTo as seekBy.
      seekTo: (target: number) => void goTo(target),
      // Read-only helpers for the scrubber PREVIEW (no seek): the current committed position, the
      // scrubbable bounds, and a scrubber view computed at an arbitrary target time.
      currentEffective: () => currentEffective(),
      floor: () => slotsRef.current[0]?.startS ?? now(),
      liveEdge: () => now(),
      previewScrubber: (target: number) => buildScrubber(target, now()),
      // ── Mouse seeking (browser mode) ──────────────────────────────────
      // Inverse of the scrubber's non-linear `mapT`: bar fraction (0..1) → absolute effective time,
      // against a given anchor program. `effectiveAtPct` uses the CURRENT anchor (click); the drag trio
      // PINS the anchor at `beginDrag` so the window doesn't re-center while dragging.
      effectiveAtPct: (pct: number) => {
        const focus = focusFor(currentEffective());
        return focus ? clampToDvr(invMapT(pct, focus)) : currentEffective();
      },
      beginDrag: () => {
        dragFocusRef.current = focusFor(currentEffective());
      },
      dragScrubberAt: (pct: number): { view: ScrubberView; target: number } => {
        const focus = dragFocusRef.current ?? focusFor(currentEffective());
        const target = focus ? clampToDvr(invMapT(pct, focus)) : currentEffective();
        return { view: buildScrubber(target, now(), focus ?? undefined), target };
      },
      endDrag: () => {
        dragFocusRef.current = null;
      },
      // Pause without toggling (mouse-drag freezes playback; the release seek resumes via goTo).
      pause: () => {
        const cur = currentRef.current;
        if (cur?.kind === "PROGRAM") {
          videoRef.current?.pause();
        }
        pausedRef.current = true;
        setStatus((s) => ({ ...s, paused: true }));
      },
      restart: () => {
        const cur = currentRef.current;
        if (!cur) return;
        // Restart the SLOT you're in; in a (live) bumper there's no aired program to
        // restart → just jump back to live (which may leave you sitting in the bumper).
        if (cur.kind === "BUMPER") void goTo(now());
        else void goTo(cur.startS);
      },
    }),
    [goTo, now, currentEffective, tryPlay, buildScrubber, focusFor, clampToDvr, invMapT],
  );

  return {
    videoRef,
    status,
    controls,
    tracks,
    loadingTimeline: timeline.isLoading,
  };
}
