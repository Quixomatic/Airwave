import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type GuideMeta, type MediaInfo, type Track, type TimelineSlot } from "../../lib/api";
import { deviceId } from "../../lib/device";
import { playbackPrefsQuery } from "../../lib/playback-prefs";
import { getSubtitleCarry, getSubtitleRender, MPV_SUBTITLE_CAPS } from "../../lib/subtitle-pref";
import { applySubtitleStyle } from "../../lib/subtitle-style";
import { mpv, mpvEvents, type MpvLoaded } from "./mpv";

/**
 * The tv-tauri channel player — the effectiveTime clock + DVR ported from tv-native's `use-tv-player`,
 * driving the full-window **Rust mpv** surface (Tauri commands + `mpv:*` events) instead of an
 * `<MpvPlayerView>`. Derives the current slot + offset from the real playback position, rolls at
 * boundaries, and — the DVR — `goTo(anyTime)` rewinds out of the current program through the bumper
 * into the previous one. Emits a multi-segment scrubber view.
 *
 * Seams vs tv-native: `viewRef.current?.play/pause/seek` → `mpv.play/pause/seek`; `setSource` →
 * `mpv.load`; view events → `mpvEvents.*` listeners. The ambient bumper-music bed (a second audio
 * engine) is DEFERRED — bumpers use the proven pause-and-hold path (the program stays loaded, mpv
 * pauses, and rolling out resumes in place).
 */
type SlotEntry = { slot: TimelineSlot; startS: number; endS: number };
type Current = {
  index: number;
  kind: "PROGRAM" | "BUMPER";
  startS: number;
  endS: number;
  ratingKey: string | null;
  guide: GuideMeta;
  offset: number;
  playStartCurrentTime: number;
  baselineReady: boolean;
  session: string | null;
  mode?: MediaInfo["mode"];
  delivery?: Delivery;
};

export type Delivery = {
  mode: "direct" | "http" | "hls";
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  videoDecision: string | null;
  audioDecision: string | null;
  connection: "local" | "remote" | "relay" | null;
  /** The label of the audio track mpv was told to select on a direct play (the FeaturePanel readout). */
  directAudioLabel?: string | null;
  /** The audio track the server chose (a pick, a preferred language, or a decodable companion), for the picker. */
  audio?: { streamId: string; source: "pick" | "preference" | "companion" } | null;
  /** The selected subtitle: drawn by mpv ("native") or burned into a Plex transcode ("burn"). */
  subtitle?: { streamId: string; codec: string; how: "native" | "burn" } | null;
};

export type ScrubberSegment = { kind: "PROGRAM" | "BUMPER"; leftPct: number; widthPct: number; current: boolean; fillPct: number };
export type ScrubberView = { segments: ScrubberSegment[]; thumbPct: number; livePct: number; liveVisible: boolean; slotPositionS: number; atLive: boolean; behindS: number };

export type PlayerStatus = {
  loading: boolean;
  buffering: boolean;
  state: "program" | "bumper" | "off" | "idle";
  guide: GuideMeta | null;
  paused: boolean;
  bumperRemaining: number | null;
  bumperElapsed: number | null;
  bumperTotal: number | null;
  bumperKey: string | null;
  canRestart: boolean;
  error: string | null;
  scrubber: ScrubberView | null;
  delivery: Delivery | null;
};

const LIVE_THRESHOLD = 5;
const PEEK_L = 0.14;
const PEEK_R = 0.14;
const LOOKBACK_S = 6 * 60;
const LOOKAHEAD_S = 6 * 60;
// Resume-stall watchdog: after unpausing, if mpv produces NO progress for this long, the stream is
// dead (a paused Plex session got reaped) → re-establish at the same spot. Bounded by MAX_RETRIES.
const RESUME_STALL_MS = 5000;
const RESUME_MAX_RETRIES = 2;

const titleOf = (g?: GuideMeta | null) => (!g ? "" : g.showTitle ? `${g.showTitle} — ${g.title}` : g.title);

export type PlayerOptions = { quality?: string; audioStreamId?: string; subtitleStreamId?: string; audioMode?: string };

export function useTvPlayer(channelId: string | null, options: PlayerOptions = {}, scrubberActive = true) {
  const positionSecRef = useRef(0); // latest time-pos (seconds); the effectiveTime clock reads this
  const playingRef = useRef(false);
  const paramsKey = `${options.quality ?? ""}|${options.audioStreamId ?? ""}|${options.subtitleStreamId ?? ""}|${options.audioMode ?? ""}`;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const scrubberActiveRef = useRef(scrubberActive);
  scrubberActiveRef.current = scrubberActive;

  const timeline = useQuery({ queryKey: ["timeline", channelId], queryFn: () => api.timeline(channelId!, 360, 180), refetchInterval: 120_000, enabled: !!channelId });

  const clockOffset = useRef(0);
  const slotsRef = useRef<SlotEntry[]>([]);
  const currentRef = useRef<Current | null>(null);
  // The Plex transcode this player last loaded, and the channel it was resolved on. Each program load / seek
  // re-resolve starts a NEW session; the old one must be stopped or it keeps transcoding until Plex reaps it
  // (~5 min), and a few stacked burn-in transcodes starve the live one. Stops only when the session id
  // CHANGES, so a same-session reopen or freeze-recovery retry never kills the stream it is reopening.
  const transcodeRef = useRef<{ channelId: string; session: string } | null>(null);
  const swapTranscode = useCallback((next: { channelId: string; session: string } | null) => {
    const prev = transcodeRef.current;
    transcodeRef.current = next;
    if (prev && prev.session !== next?.session) void api.stop(prev.channelId, prev.session).catch(() => {});
  }, []);
  const bumperEffRef = useRef(0);
  const pausedRef = useRef(false);
  const lastTick = useRef(Date.now());
  const genRef = useRef(0);
  const transitioning = useRef(false);
  const decodedDimsRef = useRef({ w: 0, h: 0 });
  const logCtxRef = useRef<Record<string, unknown> | null>(null);
  const loadStartRef = useRef(0);
  const currentUrlRef = useRef<string | null>(null);
  // The subtitle instruction mpv is carrying out for the loaded file ("" = none), so a subtitle switch that keeps
  // the same file is applied in place instead of reloading it.
  const appliedSubRef = useRef("");
  // The audio track mpv was told to select for the loaded file (0 = its own choice), switched in place on the same file.
  const appliedAidRef = useRef(0);
  // The language and label of the subtitle the server last said was on, echoed on the next request so the next
  // program shows the same language (its stream ids all differ). Kept when a program lacks the language.
  const subCarryRef = useRef<{ lang: string; label: string; forced?: boolean } | null>(null);
  const firstProgressRef = useRef(false);
  const stallTicksRef = useRef(0);
  const lastPosSampleRef = useRef(0);
  const baselineArmedRef = useRef(false);
  const bufferingRef = useRef(false);
  // Latest heartbeat closure — the once-mounted interval + togglePause both call it (see below).
  const beatRef = useRef<() => void>(() => {});
  const loggedRef = useRef(false);
  const lastProgressAtRef = useRef(0);
  const resumeWatchRef = useRef(false);
  const resumeDeadlineRef = useRef(0);
  const resumeAttemptsRef = useRef(0);

  const [tracks, setTracks] = useState<{ audio: Track[]; subtitle: Track[] }>({ audio: [], subtitle: [] });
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
  const [status, setStatus] = useState<PlayerStatus>({ loading: true, buffering: false, state: "idle", guide: null, paused: false, bumperRemaining: null, bumperElapsed: null, bumperTotal: null, bumperKey: null, canRestart: false, error: null, scrubber: null, delivery: null });

  const now = useCallback(() => (Date.now() + clockOffset.current) / 1000, []);

  const recordLog = useCallback((outcome?: "playing" | "not_decoding" | "error", errorDetail?: string | null) => {
    const ctx = logCtxRef.current;
    if (!ctx) return;
    loggedRef.current = true;
    const dims = decodedDimsRef.current;
    const decoded = dims.w > 0 && dims.h > 0;
    const finalOutcome = outcome ?? (decoded ? "playing" : "not_decoding");
    const diag = errorDetail ?? (finalOutcome === "not_decoding" ? `stuck: firstFrame=${firstProgressRef.current} buffering=${bufferingRef.current}` : null);
    void api.logPlayback({ ...ctx, outcome: finalOutcome, decodedWidth: dims.w, decodedHeight: dims.h, error: diag }).catch(() => {});
  }, []);

  const currentEffective = useCallback((): number => {
    const cur = currentRef.current;
    if (!cur) return now();
    if (cur.kind === "PROGRAM") return cur.baselineReady ? cur.startS + cur.offset + (positionSecRef.current - cur.playStartCurrentTime) : cur.startS + cur.offset;
    return bumperEffRef.current;
  }, [now]);

  const goTo = useCallback(
    async (target: number) => {
      const slots = slotsRef.current;
      if (!channelId || slots.length === 0 || transitioning.current) return;
      transitioning.current = true;
      try {
        const clamped = Math.min(now(), Math.max(slots[0]!.startS, target));
        const entry = slots.find((s) => clamped >= s.startS && clamped < s.endS);
        if (!entry) {
          currentRef.current = null;
          void mpv.stop();
          setStatus((s) => ({ ...s, loading: false, state: "off" }));
          return;
        }
        if (entry.slot.kind === "BUMPER" || !entry.slot.ratingKey) {
          // Bumper: pause-and-hold — keep the current PROGRAM loaded (mpv `pause` is a persistent
          // property) and deliberately KEEP `currentUrlRef` on it, so rolling back out into the SAME
          // program resolves `sameMedia` → resume-in-place. (Ambient bumper music is deferred.)
          currentRef.current = { index: slots.indexOf(entry), kind: "BUMPER", startS: entry.startS, endS: entry.endS, ratingKey: null, guide: entry.slot.guide, offset: 0, playStartCurrentTime: 0, baselineReady: true, session: null };
          bumperEffRef.current = clamped;
          pausedRef.current = false;
          resumeWatchRef.current = false; // a bumper isn't a program stream — don't let the watchdog fire
          void mpv.pause();
          return;
        }
        setMode();
        const gen = ++genRef.current;
        const offset = Math.max(0, Math.floor(clamped - entry.startS));
        setStatus((s) => ({ ...s, loading: true, error: null, buffering: true }));
        const requestedSub = optionsRef.current.subtitleStreamId;
        let info: MediaInfo;
        try {
          info = await api.media(channelId, entry.slot.ratingKey, offset, {
            deviceId: deviceId(),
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
            subs: getSubtitleRender() === "burn" ? undefined : MPV_SUBTITLE_CAPS,
            audioSelect: ["aid"],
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
        // The server's audio instruction for this file: the mpv track to select on a direct play (0 = mpv's own choice).
        const aid = info.mode === "direct" && info.audio?.delivery === "direct" ? (info.audio.aid ?? 0) : 0;
        const delivery: Delivery = {
          mode: info.mode,
          container: info.decision?.container ?? info.container ?? null,
          videoCodec: info.videoCodec ?? info.decision?.videoCodec ?? null,
          audioCodec: info.audioCodec ?? info.decision?.audioCodec ?? null,
          videoDecision: info.decision?.videoDecision ?? null,
          audioDecision: info.decision?.audioDecision ?? null,
          connection: info.connection ?? null,
          subtitle: info.subtitle ? { streamId: info.subtitle.streamId, codec: info.subtitle.codec, how: info.subtitle.delivery === "burn" ? "burn" : "native" } : null,
          directAudioLabel: aid > 0 ? info.audio?.label ?? null : null,
          audio: info.audio ? { streamId: info.audio.streamId, source: info.audio.source } : null,
        };
        // The server's subtitle instruction for this file: select an embedded track, or load a sidecar file.
        const sub = info.subtitle;
        const local =
          sub?.delivery === "embedded"
            ? { sid: sub.sid }
            : sub?.delivery === "sidecar"
              ? { sid: sub.sid, subFile: sub.url }
              : undefined;
        const subKey = local && sub ? `${sub.delivery}:${sub.streamId}` : "";
        const loaded: Current = { index: slots.indexOf(entry), kind: "PROGRAM", startS: entry.startS, endS: entry.endS, ratingKey: entry.slot.ratingKey, guide: entry.slot.guide, offset, playStartCurrentTime: 0, baselineReady: false, session: info.session, mode: info.mode, delivery };
        swapTranscode(info.session ? { channelId, session: info.session } : null);
        currentRef.current = loaded;
        pausedRef.current = false;
        setTracks({ audio: info.audioTracks, subtitle: info.subtitleTracks });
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
          connection: info.connection ?? null,
        };
        loadStartRef.current = Date.now();
        const sameMedia = info.url === currentUrlRef.current;
        currentUrlRef.current = info.url;
        if (sameMedia) {
          // Already the loaded file/stream — a DVR seek within it (or rolling out of a bumper into the
          // program we paused). Resume in place: seek (still paused) then one play().
          positionSecRef.current = offset;
          if (info.mode === "direct") {
            loaded.playStartCurrentTime = offset;
            loaded.baselineReady = true;
            void mpv.seek(offset);
          } else {
            baselineArmedRef.current = true; // transcode URL already positioned; anchor off next progress
          }
          if (aid !== appliedAidRef.current) {
            // An audio switch on the same file: select the track in place (the load option scopes it to this file).
            appliedAidRef.current = aid;
            void mpv.setAudioTrack(aid > 0 ? String(aid) : "auto").catch(() => {
              if (currentUrlRef.current === info.url) appliedAidRef.current = -1;
            });
          }
          if (subKey !== appliedSubRef.current) {
            // A subtitle switch on the same file: apply it in place (an embedded track keeps its number; a sidecar
            // is added, then selected only if it's still the choice for this file once its download finishes, so a
            // newer pick made meanwhile wins). A failed apply is forgotten so the next resolve of this file retries it.
            appliedSubRef.current = subKey;
            const fileUrl = info.url;
            const stillCurrent = () => appliedSubRef.current === subKey && currentUrlRef.current === fileUrl;
            const apply =
              sub?.delivery === "sidecar"
                ? mpv.addSubtitle(sub.url).then((id) => (stillCurrent() ? mpv.setSubtitleTrack(String(id)) : undefined))
                : mpv.setSubtitleTrack(local ? String(local.sid) : "no");
            apply.catch(() => {
              if (stillCurrent()) appliedSubRef.current = "";
            });
          }
          void mpv.play();
        } else {
          decodedDimsRef.current = { w: 0, h: 0 };
          positionSecRef.current = 0;
          firstProgressRef.current = false;
          baselineArmedRef.current = false; // anchor only after THIS source's mpv:loaded (barrier)
          bufferingRef.current = false;
          loggedRef.current = false;
          // A raw file opens AT the offset (mpv start=); a transcode URL already encodes it → open at 0.
          appliedSubRef.current = subKey;
          appliedAidRef.current = aid;
          void mpv.load(info.url, info.mode === "direct" ? offset : 0, local, aid);
          if (!pausedRef.current) void mpv.play();
          setTimeout(() => {
            if (gen === genRef.current && !loggedRef.current) recordLog();
          }, 6000);
        }
      } finally {
        transitioning.current = false;
      }
    },
    [channelId, now, recordLog],
  );

  // ── mpv event handlers (fed by the Rust `mpv:*` Tauri events) ──────────────
  const onProgress = useCallback((t: number) => {
    positionSecRef.current = t;
    lastProgressAtRef.current = Date.now();
    const loaded = currentRef.current;
    if (loaded && loaded.kind === "PROGRAM" && !loaded.baselineReady && baselineArmedRef.current) {
      loaded.playStartCurrentTime = t;
      loaded.baselineReady = true;
      baselineArmedRef.current = false;
    }
    if (!firstProgressRef.current) firstProgressRef.current = true;
  }, []);

  const onLoad = useCallback(
    (e: MpvLoaded) => {
      decodedDimsRef.current = { w: e.width, h: e.height };
      playingRef.current = true;
      if (currentRef.current?.kind === "PROGRAM" && !currentRef.current.baselineReady) baselineArmedRef.current = true;
      if (!pausedRef.current) void mpv.play(); // mpv `pause` persists across loadfile → re-assert
      recordLog(e.width > 0 && e.height > 0 ? "playing" : "not_decoding");
      setStatus((s) => (s.buffering ? { ...s, buffering: false } : s));
    },
    [recordLog],
  );

  const onIdle = useCallback((idle: boolean) => {
    bufferingRef.current = idle;
    setStatus((s) => (s.buffering === idle ? s : { ...s, buffering: idle }));
  }, []);

  const onEof = useCallback(() => {
    // mpv reached the media end. `keep-open` stalls the position clock, so roll to the next slot if
    // we're within 2s of it (tv-native/tv-web's `ended` handler). goTo's guard dedupes with the tick.
    const cur = currentRef.current;
    if (cur?.kind === "PROGRAM" && currentEffective() >= cur.endS - 2) void goTo(cur.endS);
  }, [goTo, currentEffective]);

  // Subscribe to the Rust mpv events once; route to the latest handlers via refs (no resubscribe).
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;
  const onEofRef = useRef(onEof);
  onEofRef.current = onEof;
  useEffect(() => {
    const subs = [
      mpvEvents.onTimePos((t) => onProgressRef.current(t)),
      mpvEvents.onLoaded((e) => onLoadRef.current(e)),
      mpvEvents.onIdle((idle) => onIdleRef.current(idle)),
      mpvEvents.onEof(() => onEofRef.current()),
      mpvEvents.onEnd(() => onEofRef.current()),
    ];
    return () => subs.forEach((p) => void p.then((u) => u()));
  }, []);

  // The subtitle style is global to the one mpv; hand it the saved style once the player is up (changes apply live).
  useEffect(applySubtitleStyle, []);

  // The scrubber's anchor program for a given time: the slot you're in, or (in a bumper) the nearest
  // PROGRAM. Extracted so the mouse-drag path can PIN it (hold the focus fixed during a drag) and the
  // click→time inverse can use the same anchor.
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

  // `focusOverride` pins the anchor program (mouse drag) so the window doesn't re-center mid-drag; omit it
  // for the normal auto-anchored render.
  const buildScrubber = useCallback(
    (effective: number, nowS: number, focusOverride?: SlotEntry): ScrubberView => {
    const slots = slotsRef.current;
    const behindS = Math.max(0, nowS - effective);
    const atLive = behindS < LIVE_THRESHOLD;
    const curIdx = slots.findIndex((s) => effective >= s.startS && effective < s.endS);
    const cur = curIdx >= 0 ? slots[curIdx]! : null;
    const focus = focusOverride ?? focusFor(effective);
    if (!focus) return { segments: [], thumbPct: 0, livePct: 100, liveVisible: false, slotPositionS: 0, atLive, behindS };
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

  // The tick — derive effectiveTime, roll at boundaries, publish status.
  useEffect(() => {
    const id = setInterval(() => {
      const t = now();
      const wallDt = (Date.now() - lastTick.current) / 1000;
      lastTick.current = Date.now();
      const cur = currentRef.current;
      if (!cur) return;

      if (resumeWatchRef.current && Date.now() >= resumeDeadlineRef.current) {
        const stalledMs = Date.now() - lastProgressAtRef.current;
        if (pausedRef.current || stalledMs < RESUME_STALL_MS) {
          resumeWatchRef.current = false;
          resumeAttemptsRef.current = 0;
        } else if (resumeAttemptsRef.current < RESUME_MAX_RETRIES) {
          resumeAttemptsRef.current += 1;
          resumeDeadlineRef.current = Date.now() + RESUME_STALL_MS;
          void goTo(currentEffective());
          return;
        } else {
          resumeWatchRef.current = false;
          pausedRef.current = true;
          void mpv.pause();
          setStatus((s) => ({ ...s, loading: false, buffering: false, paused: true, error: "Playback stopped. Press Play to retry." }));
          return;
        }
      }

      let effective: number;
      if (cur.kind === "PROGRAM") {
        effective = currentEffective();
        if (effective >= cur.endS - 0.25) {
          void goTo(cur.endS);
          return;
        }
        // Backstop for mpv keep-open EOF (stalls without an END_FILE): near the slot end, if the clock
        // has STALLED while playing for ~1.5s, the media hit EOF → roll into the bumper.
        if (effective >= cur.endS - 10 && !pausedRef.current && !bufferingRef.current) {
          if (Math.abs(positionSecRef.current - lastPosSampleRef.current) < 0.05) stallTicksRef.current += 1;
          else stallTicksRef.current = 0;
          lastPosSampleRef.current = positionSecRef.current;
          if (stallTicksRef.current >= 3) {
            stallTicksRef.current = 0;
            void goTo(cur.endS);
            return;
          }
        } else {
          stallTicksRef.current = 0;
          lastPosSampleRef.current = positionSecRef.current;
        }
      } else {
        if (!pausedRef.current) bumperEffRef.current += wallDt;
        effective = bumperEffRef.current;
        if (effective >= cur.endS) {
          void goTo(cur.endS);
          return;
        }
      }
      const isBumperSlot = cur.kind === "BUMPER";
      setStatus((s) => ({
        ...s,
        loading: false,
        state: isBumperSlot ? "bumper" : "program",
        guide: cur.guide,
        paused: pausedRef.current,
        bumperRemaining: isBumperSlot ? Math.max(0, Math.ceil(cur.endS - effective)) : null,
        bumperElapsed: isBumperSlot ? Math.max(0, effective - cur.startS) : null,
        bumperTotal: isBumperSlot ? Math.max(0, cur.endS - cur.startS) : null,
        bumperKey: isBumperSlot ? String(Math.round(cur.startS)) : null,
        canRestart: cur.kind === "PROGRAM",
        scrubber: scrubberActiveRef.current ? buildScrubber(effective, t) : null,
        delivery: cur.kind === "PROGRAM" ? cur.delivery ?? null : null,
      }));
    }, 500);
    return () => clearInterval(id);
  }, [now, goTo, currentEffective, buildScrubber]);

  // The heartbeat body lives in a ref so the interval can mount once and togglePause can fire an immediate beat.
  // playbackState comes from mpv. paused is checked BEFORE buffering: mpv's `core-idle` (our bufferingRef) is
  // true while paused too, so buffering-first would report "buffering" on a steady-state beat while paused and
  // the server would read that as active → a phantom playback.resumed. Paused-first keeps a paused player paused.
  beatRef.current = () => {
    const cur = currentRef.current;
    if (!channelId || !cur) return;
    const eff = currentEffective();
    const playbackState = pausedRef.current ? "paused" : bufferingRef.current ? "buffering" : "playing";
    void api
      .heartbeat({
        channelId,
        deviceId: deviceId(),
        state: cur.kind === "BUMPER" ? "bumper" : "program",
        playbackState,
        ratingKey: cur.ratingKey,
        title: titleOf(cur.guide),
        delaySeconds: Math.max(0, Math.round(now() - eff)),
        positionAt: new Date(eff * 1000).toISOString(),
        transcodeSession: cur.session ?? null,
      })
      .catch(() => {});
  };

  // Heartbeat the watch session (~10s) for Now Watching + orphan-transcode reap; end it only on real teardown.
  useEffect(() => {
    const id = setInterval(() => beatRef.current(), 10_000);
    beatRef.current();
    return () => {
      clearInterval(id);
      void api.endSession(deviceId()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Channel change (incl. → null on Close): release the current media + reset the clock.
  const prevChannelRef = useRef(channelId);
  useEffect(() => {
    if (prevChannelRef.current === channelId) return;
    prevChannelRef.current = channelId;
    swapTranscode(null);
    genRef.current++;
    currentRef.current = null;
    currentUrlRef.current = null;
    positionSecRef.current = 0;
    transitioning.current = false;
    resumeWatchRef.current = false;
    if (!channelId) {
      void mpv.stop();
      // The mpv player is persistent (never unmounts), so closing = channelId→null is the real "stopped
      // watching" signal — end the session now instead of waiting for the reaper. (A channel→channel change
      // keeps the session, so this only fires on Close.)
      void api.endSession(deviceId()).catch(() => {});
    }
    setStatus((s) => ({ ...s, loading: !!channelId, state: "idle", error: null, guide: null, scrubber: null, delivery: null, paused: false }));
  }, [channelId]);

  // Build slots + bootstrap at live on first load.
  useEffect(() => {
    if (!timeline.data) return;
    clockOffset.current = new Date(timeline.data.serverTime).getTime() - Date.now();
    slotsRef.current = timeline.data.slots.map((slot) => {
      const startS = new Date(slot.startsAt).getTime() / 1000;
      return { slot, startS, endS: startS + slot.durationSeconds };
    });
    if (currentRef.current === null && slotsRef.current.length > 0) void goTo(now());
  }, [timeline.data, goTo, now]);

  // Re-resolve the current program at the same spot on a quality/audio/subtitle change.
  useEffect(() => {
    if (currentRef.current?.kind === "PROGRAM") void goTo(currentEffective());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey]);

  const controls = useMemo(
    () => ({
      togglePause: () => {
        const cur = currentRef.current;
        if (cur?.kind === "PROGRAM") {
          if (pausedRef.current) {
            void mpv.play();
            pausedRef.current = false;
            resumeWatchRef.current = true;
            resumeDeadlineRef.current = Date.now() + RESUME_STALL_MS;
            resumeAttemptsRef.current = 0;
          } else {
            void mpv.pause();
            pausedRef.current = true;
            resumeWatchRef.current = false;
          }
        } else {
          pausedRef.current = !pausedRef.current;
        }
        setStatus((s) => ({ ...s, paused: pausedRef.current, error: pausedRef.current ? s.error : null }));
        // Immediate heartbeat so playback.paused/resumed lands in ~ms (mpv toggles pause imperatively, no event).
        beatRef.current();
      },
      jumpToLive: () => void goTo(now()),
      seekBy: (seconds: number) => void goTo(currentEffective() + seconds),
      // Absolute seek (the debounced scrubber's single commit) — same agnostic goTo as seekBy.
      seekTo: (target: number) => void goTo(target),
      // Read-only helpers for the scrubber PREVIEW (no seek): current position, scrub bounds, and a
      // scrubber view computed at an arbitrary target time.
      currentEffective: () => currentEffective(),
      floor: () => slotsRef.current[0]?.startS ?? now(),
      liveEdge: () => now(),
      previewScrubber: (target: number) => buildScrubber(target, now()),
      // ── Mouse seeking (tv-tauri desktop) ──────────────────────────────────
      // Inverse of the scrubber's non-linear `mapT`: bar fraction (0..1) → absolute effective time, against
      // a given anchor program. `effectiveAtPct` uses the CURRENT anchor (click); the drag trio PINS the
      // anchor at `beginDrag` so the window doesn't re-center while dragging.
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
          void mpv.pause();
          resumeWatchRef.current = false;
        }
        pausedRef.current = true;
        setStatus((s) => ({ ...s, paused: true }));
      },
      restart: () => {
        const cur = currentRef.current;
        if (!cur) return;
        if (cur.kind === "BUMPER") void goTo(now());
        else void goTo(cur.startS);
      },
    }),
    [goTo, now, currentEffective, buildScrubber, focusFor, invMapT, clampToDvr],
  );

  return { status, controls, tracks, titleOf };
}

/** Placeholder for the tv-native `setMode` (hybrid audio/video engine) — the ambient bumper-music
 *  bed is deferred, so programs are always video. Kept as a call-site marker for when it lands. */
function setMode() {
  /* video-only for now */
}
