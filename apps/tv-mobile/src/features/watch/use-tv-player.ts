// Copied from apps/tv-native/src/features/watch/use-tv-player.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { useQuery } from "@tanstack/react-query";
import { mpvDisplay, type MpvPlayerViewRef } from "@airwave/mpv-player";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";

import { api, type BumperMusic, type GuideMeta, type MediaInfo, type Track, type TimelineSlot } from "@/lib/api";
import { getServerUrl, getToken } from "@/lib/auth";
import { APP_VERSION } from "@/lib/app-info";
import { deviceId } from "@/lib/device";
import { playbackPrefsQuery } from "@/lib/playback-prefs";
import { getSubtitleCarry } from "@/lib/subtitle-pref";
import { getSubtitleRender } from "@/lib/subtitle-render-pref";

import { initialBufferingBackstop, stepBufferingBackstop } from "./buffering-backstop";
import { initialFreezeState, stepFreeze } from "./freeze-recovery";
import { buildDiagnostics, EventLog, PROBLEM_OUTCOMES, sessionKey } from "./playback-diagnostics";
import { restartTarget } from "./restart";
import { subtitleCaps, subtitleForPlayer } from "./subtitle-delivery";

/**
 * The tv-native channel player — the effectiveTime clock + DVR ported from tv-web's `use-tv-player`,
 * driving an **mpv** view (`@airwave/mpv-player`, source-prop + event-driven, seconds — a real seekable media element). Derives the current slot + offset from real
 * playback position, rolls at boundaries, and — the DVR — `goTo(anyTime)` rewinds OUT of the current
 * program through the bumper into the previous one. Emits a multi-segment scrubber view.
 *
 * Still deferred (needs the libVLC swap / more device iteration): session heartbeat/logging, track
 * selection wiring, native-first direct-play retry. HLS/transcode is handled by the server profile.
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
  /** The subtitle the server showed (null: none, or an older server that doesn't say). */
  subtitleStreamId?: string | null;
  /** The selected subtitle: drawn by mpv ("native") or burned into a Plex transcode ("burn"). */
  subtitle?: { codec: string; how: "native" | "burn" } | null;
  /** The audio track the server chose (a pick, a preferred language, or a decodable companion), for the picker. */
  audio?: { streamId: string; source: "pick" | "preference" | "companion" } | null;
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
  /** Position within the current bumper on the timeline, in seconds (null outside a bumper). Updates on DVR
   *  scrub, so the ambient music bed can be DERIVED from it (seek + fade). Mirrors tv-web. */
  bumperElapsed: number | null;
  /** The current bumper's full length in seconds (null outside a bumper). */
  bumperTotal: number | null;
  /** Stable key for the CURRENT bumper occurrence (its timeline start) — for a deterministic track pick that
   *  survives scrubbing. Null outside a bumper. */
  bumperKey: string | null;
  canRestart: boolean;
  error: string | null;
  scrubber: ScrubberView | null;
  delivery: Delivery | null;
};

const LIVE_THRESHOLD = 5;
const PEEK_L = 0.14;
const PEEK_R = 0.14;
// Ambient bumper-music bed (folded in from the old use-bumper-music hook — now driven on the ONE hybrid
// engine instead of a second libmpv instance). Track pick is deterministic from the bumper's start second
// (survives scrubbing); volume + loop-position are DVR-derived from the bumper's elapsed.
const BUMPER_SEEK_THRESHOLD = 1.5;
const BUMPER_TICK_FADE_MS = 600; // fade a touch longer than the 500ms tick so ramps stay continuous
const BUMPER_SEEK_FADE_MS = 250; // a scrub snaps faster
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function bumperVolume(elapsed: number, total: number, fadeInMs: number, fadeOutMs: number, target: number): number {
  const fin = fadeInMs / 1000;
  const fout = fadeOutMs / 1000;
  let v = target;
  if (fin > 0 && elapsed < fin) v = target * (elapsed / fin);
  const remaining = total - elapsed;
  if (fout > 0 && remaining < fout) v = Math.min(v, (target * Math.max(0, remaining)) / fout);
  return Math.max(0, Math.min(target, v));
}
const LOOKBACK_S = 6 * 60;
const LOOKAHEAD_S = 6 * 60;
// Resume-stall watchdog: after unpausing, if mpv produces NO progress for this long, the stream is dead
// (a paused Plex session got reaped) → re-establish at the same spot. Bounded by MAX_RETRIES consecutive
// reloads (reset on any real progress) so a permanently-dead stream can't loop.
const RESUME_STALL_MS = 5000;
const RESUME_MAX_RETRIES = 2;

const titleOf = (g?: GuideMeta | null) => (!g ? "" : g.showTitle ? `${g.showTitle} — ${g.title}` : g.title);

export type PlayerOptions = {
  quality?: string;
  audioStreamId?: string;
  subtitleStreamId?: string;
  audioMode?: string;
  /** tv-mobile: hold the tuned channel's first program until the caller is ready (its starting quality is known). */
  hold?: boolean;
};

export function useTvPlayer(channelId: string | null, options: PlayerOptions = {}, scrubberActive = true) {
  const hold = !!options.hold;
  const viewRef = useRef<MpvPlayerViewRef>(null);
  const [source, setSource] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(0); // mpv open-at position (seconds) — loadfile … start=<offset>
  // Content mode for the single hybrid engine: "video" for programs, "audio" for the bumper music bed (and
  // future radio). Set alongside `source`; the view applies it per-load. See .plans/mpv-hybrid-core.md.
  const [mode, setMode] = useState<"video" | "audio">("video");
  // The current program's dynamic range (server `guide.hdr` → "hdr"/"sdr"), set alongside `source` on a
  // PROGRAM load. The Android player picks the mpv VO up front from it (mediacodec_embed for HDR vs gpu-next),
  // so there's no first-frame HDR detect / re-open. Bumper/audio loads deliberately DON'T update it — and the
  // native side ignores it for audio mode anyway — so an HDR→bumper→HDR run never churns the VO. iOS ignores it.
  const [dynamicRange, setDynamicRange] = useState<"hdr" | "sdr">("sdr");
  // The server's subtitle instruction for the current program's file (track sid, plus a sidecar to load first),
  // set alongside `source`: the view passes it as per-file load options, or switches in place on the same file.
  const [subtitle, setSubtitle] = useState<{ sid: number; file: string | null }>({ sid: 0, file: null });
  // The server's audio instruction for the current program's file: the mpv track to select on a direct play (0 = mpv's
  // own choice), set alongside `source` and passed as a per-file load option, or switched in place on the same file.
  const [audioAid, setAudioAid] = useState(0);
  const positionSecRef = useRef(0); // latest onProgress currentTime (seconds); the effectiveTime clock reads this
  const playingRef = useRef(false);
  // audioMode is client-side only (mpv output layout — not a server param), but it's in the reload key so
  // flipping Stereo/Multichannel re-resolves the current program at the same spot and mpv re-inits its
  // audio chain with the new `audio-channels`.
  const paramsKey = `${options.quality ?? ""}|${options.audioStreamId ?? ""}|${options.subtitleStreamId ?? ""}|${options.audioMode ?? ""}`;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // Only the feature panel (full-screen chrome) shows the scrubber, so only build it when full — skip the
  // per-tick `buildScrubber` while a mini player is docked (browsing the guide) or off. Ref so the tick
  // reads the latest without re-creating the interval.
  const scrubberActiveRef = useRef(scrubberActive);
  scrubberActiveRef.current = scrubberActive;

  const timeline = useQuery({ queryKey: ["timeline", channelId], queryFn: () => api.timeline(channelId!, 360, 180), refetchInterval: 120_000, enabled: !!channelId });

  // Bumper-music config (track pool + volume/fades), fetched once for the session — drives the ambient bed on
  // the single hybrid engine (see the tick's bumper branch + goTo). Missing/disabled ⇒ silent bumpers.
  // Fetched on the first tune rather than at mount: the provider mounts above the routes, before sign-in.
  useEffect(() => {
    if (!channelId || bumperMusicRef.current) return;
    let cancelled = false;
    api.bumperMusic().then((d) => { if (!cancelled) bumperMusicRef.current = d; }).catch(() => {});
    return () => { cancelled = true; };
  }, [channelId]);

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
  // The language and label of the subtitle the server last said was on, echoed on the next request so the next
  // program shows the same language (its stream ids all differ). Kept when a program lacks the language.
  const subCarryRef = useRef<{ lang: string; label: string; forced?: boolean } | null>(null);
  const transitioning = useRef(false);
  const decodedDimsRef = useRef({ w: 0, h: 0 }); // onFirstPlay MediaInfo dims, for PlaybackLog
  const logCtxRef = useRef<Record<string, unknown> | null>(null); // last program-load context
  const loadStartRef = useRef(0); // Date.now() at setSource, for the [vlc] event timeline in Metro
  const currentUrlRef = useRef<string | null>(null); // last loaded URL — a same-URL goTo = DVR seek within the current direct file
  const firstProgressRef = useRef(false); // did the first onProgress arrive for the current load?
  const stallTicksRef = useRef(0); // consecutive ticks mpv's clock hasn't advanced (near-end EOF detect)
  const lastPosSampleRef = useRef(0); // last positionSecRef the tick sampled, for the stall check
  const baselineArmedRef = useRef(false); // onLoad barrier: only anchor the baseline once the NEW source
  // has loaded, so a stale onProgress from the outgoing stream can't anchor the new program's baseline.
  const bufferingRef = useRef(false); // latest onBuffering state — for the watchdog's stuck-diagnosis
  // Latest heartbeat closure — the once-mounted interval + togglePause both call it (see below).
  const beatRef = useRef<() => void>(() => {});
  // Recent player events + a snapshot builder, attached as `diagnostics` to PROBLEM play-log rows only.
  const eventsRef = useRef(new EventLog());
  // Bound to the current server + credential: a sign-out, account switch or server change discards it.
  const note = (e: string) => eventsRef.current.note(e, sessionKey(getServerUrl(), getToken()));
  const programDurRef = useRef(0); // the loaded PROGRAM file's reported duration (mpv), for the report
  const diagnosticsRef = useRef<() => Record<string, unknown>>(() => ({}));
  const loggedRef = useRef(false); // already logged this load (onLoad/onError)? the watchdog skips if so
  // Mid-program freeze detection + recovery (#31 logging, #106 reload) — see freeze-recovery.ts.
  const freezeRef = useRef(initialFreezeState());
  // The spinner's progress backstop (see buffering-backstop.ts).
  const bufferingBackstopRef = useRef(initialBufferingBackstop());
  const bufferingTransitionsRef = useRef(0); // mpv buffering transitions, so the backstop sees each new episode
  // A params (track/quality) change rejected mid-transition, replayed when it finishes (see goTo's finally).
  const paramsDirtyRef = useRef(false);
  // Start of the current freeze observation (a user/rollover move restarts it). Kept apart from
  // lastProgressAtRef, which must stay REAL mpv progress — the resume watchdog reads it as playback evidence.
  const freezeObserveFromRef = useRef(0);
  const goToRef = useRef<(target: number) => Promise<void>>(async () => {});
  // Resume-stall watchdog state (see RESUME_STALL_MS): armed on unpause; the tick reloads if mpv's clock
  // hasn't produced a progress event within the window; capped by resumeAttemptsRef (reset on progress).
  const lastProgressAtRef = useRef(0); // Date.now() of the last onProgress — the liveness signal
  const resumeWatchRef = useRef(false);
  const resumeDeadlineRef = useRef(0);
  const resumeAttemptsRef = useRef(0);
  // Ambient bumper-music bed on the single hybrid engine (folded in from use-bumper-music).
  const pendingSeekRef = useRef<number | null>(null); // a scrub commit that arrived mid-transition
  const pauseSeqRef = useRef(0); // bumps on each viewer Pause, so an in-flight load can tell it happened
  const bumperMusicRef = useRef<BumperMusic | null>(null); // config (track pool + volume/fades), fetched once
  const audioDurRef = useRef(0); // loaded bumper-music duration (from onProgress), for loop-position sync
  const lastVolRef = useRef(-1); // last commanded music fade target (−1 = none yet this bumper)
  const lastBumperElapsedRef = useRef<number | null>(null); // for scrub detection (snap fade faster)
  const bumperMusicActiveRef = useRef(false); // is the current bumper playing music on the one engine?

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
  const statusBufferingRef = useRef(status.buffering); // the spinner's flag, for the tick's backstop
  statusBufferingRef.current = status.buffering;

  const now = useCallback(() => (Date.now() + clockOffset.current) / 1000, []);

  // PlaybackLog: one row per program load — the server's decision (mode/codecs/connection, captured in
  // goTo) + the real on-device outcome (libVLC first-play dims, or an error message).
  const recordLog = useCallback((outcome?: "playing" | "not_decoding" | "error" | "stalled", errorDetail?: string | null) => {
    const ctx = logCtxRef.current;
    if (!ctx) return;
    loggedRef.current = true;
    const dims = decodedDimsRef.current;
    const decoded = dims.w > 0 && dims.h > 0;
    const finalOutcome = outcome ?? (decoded ? "playing" : "not_decoding");
    // For a stuck load (watchdog, no onLoad/onError) record WHY: did a frame ever arrive, was mpv buffering?
    const diag =
      errorDetail ?? (finalOutcome === "not_decoding" ? `stuck: firstFrame=${firstProgressRef.current} buffering=${bufferingRef.current}` : null);
    const diagnostics = PROBLEM_OUTCOMES.has(finalOutcome) ? diagnosticsRef.current() : undefined;
    void api
      .logPlayback({ ...ctx, outcome: finalOutcome, decodedWidth: dims.w, decodedHeight: dims.h, error: diag, ...(diagnostics ? { diagnostics } : {}) })
      .catch(() => {});
  }, []);

  const currentEffective = useCallback((): number => {
    const cur = currentRef.current;
    if (!cur) return now();
    if (cur.kind === "PROGRAM") return cur.baselineReady ? cur.startS + cur.offset + (positionSecRef.current - cur.playStartCurrentTime) : cur.startS + cur.offset;
    return bumperEffRef.current;
  }, [now]);

  // `reopen`: an automatic recovery (freeze / resume-stall). Forces a fresh open of the stream even when the
  // resolved URL is the one already loaded — a dead direct-play input doesn't reconnect on a seek — and never
  // overrides a Pause (or a give-up) that happened while its /media request was in flight.
  // `keepFreezeBudget`: a freeze-recovery reload keeps its bounded retry budget; any other move (a user seek,
  // Jump to Live, Restart, a program rollover) starts freeze detection afresh.
  const goTo = useCallback(
    async (target: number, opts: { reopen?: boolean; keepFreezeBudget?: boolean } = {}) => {
      const slots = slotsRef.current;
      if (!channelId || slots.length === 0 || transitioning.current) return;
      transitioning.current = true;
      if (!opts.keepFreezeBudget) {
        // A new user/rollover move starts a fresh freeze observation: reset the retry state AND the liveness
        // clock, so time spent paused before (say) a Restart isn't mistaken for a freeze of the new position.
        freezeRef.current = initialFreezeState();
        freezeObserveFromRef.current = Date.now();
      }
      try {
        const clamped = Math.min(now(), Math.max(slots[0]!.startS, target));
        const entry = slots.find((s) => clamped >= s.startS && clamped < s.endS);
        if (!entry) {
          note("off-air (no slot)");
          currentRef.current = null;
          setSource(null);
          setStatus((s) => ({ ...s, loading: false, state: "off" }));
          return;
        }
        if (entry.slot.kind === "BUMPER" || !entry.slot.ratingKey) {
          currentRef.current = { index: slots.indexOf(entry), kind: "BUMPER", startS: entry.startS, endS: entry.endS, ratingKey: null, guide: entry.slot.guide, offset: 0, playStartCurrentTime: 0, baselineReady: true, session: null };
          bumperEffRef.current = clamped;
          pausedRef.current = false;
          note("enter bumper");
          // Disarm the resume-stall watchdog: a bumper is intentionally not a program stream (no program
          // progress events), so an armed watchdog would mistake it for a dead stream, burn its retries, then
          // give up by setting pausedRef=true — poisoning the next program's resume. (Only armed after Play.)
          resumeWatchRef.current = false;

          const cfg = bumperMusicRef.current;
          if (cfg && cfg.enabled && cfg.tracks.length > 0) {
            // HYBRID single engine (.plans/mpv-hybrid-core.md): during a bumper the ONE player plays the
            // ambient MUSIC (audio mode) — the program is unloaded, and exiting the bumper cleanly RELOADS
            // the next program (video mode → volume reset → audible 5.1). One libmpv instance ⇒ one audio
            // output ⇒ no AVAudioSession contention (the whole point). The music track is picked
            // deterministically from the bumper's start second so it survives scrubbing.
            const key = String(Math.round(entry.startS));
            const track = cfg.tracks[hashString(key) % cfg.tracks.length]!;
            const url = `${getServerUrl()}${track.url}`;
            audioDurRef.current = 0;
            lastVolRef.current = -1;
            lastBumperElapsedRef.current = null;
            bumperMusicActiveRef.current = true;
            currentUrlRef.current = url;
            setMode("audio");
            setStartTime(0);
            setSource(url);
            void viewRef.current?.setLoop(true);
            void viewRef.current?.fadeVolume(0, 0); // start silent; the tick fades in from the DVR position
            void viewRef.current?.play();
          } else {
            // MUSIC OFF: the proven pause-and-hold path (no second engine, so no contention — unchanged).
            // Entering a bumper hard-pauses mpv but leaves the current program LOADED; mpv's `pause` is a
            // persistent property. Deliberately KEEP `currentUrlRef` on that program so a seek-back into the
            // SAME program resolves `sameMedia` → resume-in-place (a forced reload of an unchanged URL is a
            // no-op in both React state and the native view — the v0.9.61 regression). A DIFFERENT program
            // still reloads (URL differs).
            bumperMusicActiveRef.current = false;
            void viewRef.current?.pause();
          }
          return;
        }
        bumperMusicActiveRef.current = false;
        setMode("video");
        const gen = ++genRef.current;
        const pauseSeq = pauseSeqRef.current;
        const offset = Math.max(0, Math.floor(clamped - entry.startS));
        setStatus((s) => ({ ...s, loading: true, error: null, buffering: true }));
        const requestedSub = optionsRef.current.subtitleStreamId;
        let info: MediaInfo;
        try {
          // Ask for subtitles mpv can draw itself, unless this program will play on a video output that draws none
          // (Android's mediacodec_embed: HDR, or SDR on the SoCs that use it): then the server burns them in.
          const subs = subtitleCaps(getSubtitleRender(), mpvDisplay.drawsSubtitles(!!entry.slot.guide.hdr));
          info = await api.media(channelId, entry.slot.ratingKey, offset, { prefs: playbackPrefsQuery(), deviceId: deviceId(), quality: optionsRef.current.quality, audioStreamId: optionsRef.current.audioStreamId, subtitleStreamId: optionsRef.current.subtitleStreamId, subs, audioSelect: ["aid"], ...(getSubtitleCarry() && subCarryRef.current ? { subtitleLang: subCarryRef.current.lang, subtitleLabel: subCarryRef.current.label, subtitleForced: subCarryRef.current.forced } : {}) });
        } catch (err) {
          if (gen !== genRef.current) return;
          note(`media request failed: ${err instanceof Error ? err.message : "unknown"}`);
          // No new source was set, so no mpv event will clear the buffering flag set above: clear it here.
          setStatus((s) => ({ ...s, loading: false, buffering: false, error: err instanceof Error ? err.message : "Playback failed" }));
          return;
        }
        if (gen !== genRef.current) return;
        if (opts.reopen && pausedRef.current) {
          // Paused (or gave up) while this automatic recovery resolved — leave the player as the viewer left it.
          note("recovery result dropped (paused)");
          setStatus((s) => ({ ...s, loading: false, buffering: false }));
          return;
        }
        // Only a response to the current pick updates the carry (a newer pick already set its own).
        if (info.subtitle && optionsRef.current.subtitleStreamId === requestedSub) {
          subCarryRef.current = { lang: info.subtitle.lang, label: info.subtitle.label, forced: info.subtitle.forced };
        }
        const delivery: Delivery = {
          mode: info.mode,
          container: info.decision?.container ?? info.container ?? null,
          videoCodec: info.videoCodec ?? info.decision?.videoCodec ?? null,
          audioCodec: info.audioCodec ?? info.decision?.audioCodec ?? null,
          videoDecision: info.decision?.videoDecision ?? null,
          audioDecision: info.decision?.audioDecision ?? null,
          connection: info.connection ?? null,
          subtitleStreamId: info.subtitle?.streamId ?? null,
          subtitle: info.subtitle ? { codec: info.subtitle.codec, how: info.subtitle.delivery === "burn" ? "burn" : "native" } : null,
          audio: info.audio ? { streamId: info.audio.streamId, source: info.audio.source } : null,
        };
        const loaded: Current = { index: slots.indexOf(entry), kind: "PROGRAM", startS: entry.startS, endS: entry.endS, ratingKey: entry.slot.ratingKey, guide: entry.slot.guide, offset, playStartCurrentTime: 0, baselineReady: false, session: info.session, mode: info.mode, delivery };
        swapTranscode(info.session ? { channelId, session: info.session } : null);
        currentRef.current = loaded;
        // A Pause pressed while this request was in flight stands; otherwise the new program plays.
        if (pauseSeqRef.current === pauseSeq) pausedRef.current = false;
        setTracks({ audio: info.audioTracks, subtitle: info.subtitleTracks });
        // Pick the VO up front on Android: this program's known dynamic range. Set with `source` below so
        // it's coalesced into the single native load(). Prefer `info.hdr` from the /media response (added
        // v0.13.20 — authoritative for the resolved media), but fall back to the program's `guide.hdr` from
        // the timeline we already fetched, so this works against a server that predates that field (no server
        // upgrade required). Neither → SDR (gpu-next tone-maps, the safe default).
        setDynamicRange((info.hdr ?? entry.slot.guide.hdr) ? "hdr" : "sdr");
        // The subtitle mpv draws for this file (none when burned in or off). On the same file the view switches it
        // in place; on a new file it rides the load.
        const sub = subtitleForPlayer(info.subtitle);
        setSubtitle((s) => (s.sid === sub.sid && s.file === sub.file ? s : sub));
        setAudioAid(info.mode === "direct" && info.audio?.delivery === "direct" ? (info.audio.aid ?? 0) : 0);
        // mpv loads by setting the source prop; `startTime` opens direct-play AT the offset (loadfile
        // start=). Baseline is set in onLoad/onFirstFrame — see the event handlers below.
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
        // A recovery of the stream that's already loaded must REOPEN it (native reload), not seek within it.
        const reopenInPlace = sameMedia && !!opts.reopen;
        if (sameMedia && !reopenInPlace) {
          // The target program is ALREADY the loaded file/stream — a DVR seek within it, or rolling back
          // out of a bumper into the program we paused for it. No reload happens (an unchanged URL is a
          // no-op in both React state and the native view), so we RESUME IN PLACE. mpv `pause` is a
          // PERSISTENT property (survives the bumper's pause + loadfile/seek), so onLoad won't fire and we
          // must play() explicitly.
          console.log(`[mpv] RESUME ${offset}s (same media, ${info.mode})`);
          note(`resume ${info.mode} @${offset}s`);
          positionSecRef.current = offset;
          // SEEK (while still paused) THEN a single play(). Seeking a paused mpv is silent, so there's no
          // audio artifact; the plain `pause=no` then resumes cleanly at the new position (exactly what the
          // Play button does). We formerly play()'d BEFORE the seek (v0.9.68) to force a resume, but that was
          // compensating for the AVAudioSession conflict between the two mpv cores that ACTUALLY caused the
          // stall — fixed in v0.9.69 by harmonizing their shared session. With that gone, playing first only
          // resumes at the OLD (pre-bumper) position for a beat before the seek → an audible crackle. So:
          // seek first, then one play().
          if (info.mode === "direct") {
            // A raw file's URL is offset-independent → seek to the new position (fast ffmpeg estimate); its
            // time-pos IS the media offset, so the baseline can be anchored inline.
            loaded.playStartCurrentTime = offset;
            loaded.baselineReady = true;
            void viewRef.current?.seek(offset);
          } else {
            // A transcode URL already encodes its offset — the stream is positioned, don't seek. Anchor the
            // baseline off the next real onProgress (its time-pos may be 0- or offset-based), like a fresh
            // load's onLoad barrier, rather than guessing here.
            baselineArmedRef.current = true;
          }
          if (!pausedRef.current) void viewRef.current?.play();
          // No reload, so neither onLoad nor onFirstFrame fires again (native emits each once per file), and a seek into
          // cached data produces no paused-for-cache transition either. Mirror mpv's real buffering state instead of the
          // `buffering: true` set above, or the spinner would stay over a stream that plays fine.
          const buffering = bufferingRef.current;
          setStatus((s) => (s.buffering === buffering ? s : { ...s, buffering }));
        } else {
          decodedDimsRef.current = { w: 0, h: 0 };
          positionSecRef.current = 0;
          firstProgressRef.current = false;
          // Disarm: the baseline anchors only after THIS new source's onLoad fires (barrier below), so a
          // stale onProgress from the outgoing stream can't anchor it. Until then currentEffective uses
          // the baselineReady=false path (startS + offset = the target), which is already correct.
          baselineArmedRef.current = false;
          bufferingRef.current = false;
          loggedRef.current = false;
          note(`${reopenInPlace ? "reopen" : "load"} ${info.mode} @${offset}s ${info.connection ?? "?"}`);
          programDurRef.current = 0;
          console.log(`[mpv] ${reopenInPlace ? "REOPEN" : "LOAD"} mode=${info.mode} offset=${offset}s conn=${info.connection ?? "?"} ${info.container ?? "?"}/${info.videoCodec ?? "?"}/${info.audioCodec ?? "?"} ${info.url.replace(/\/hls\/[^/]+\//, "/hls/<handle>/").slice(0, 90)}`);
          if (reopenInPlace) {
            // Same URL → the `source` prop wouldn't change, so ask the native view to reload it explicitly.
            void viewRef.current?.reload(info.mode === "direct" ? offset : 0);
          } else {
            setStartTime(info.mode === "direct" ? offset : 0);
            setSource(info.url);
          }
          // Proactively clear mpv's pause here — do NOT rely solely on onLoad to un-pause. mpv's `pause`
          // is PERSISTENT across loadfile, so entering a bumper (which pauses) leaves the next program
          // loading paused. The fast path above already plays explicitly; this reload path used to depend
          // entirely on the onLoad event's play(), which is a single point of failure: in a seek-back
          // sequence (program → bumper → previous program → bumper → program) there are several
          // consecutive loadfile-while-paused loads, and if that final onLoad's play() doesn't stick the
          // program sits paused on a black frame. Setting pause=no now (a durable property — order vs the
          // loadfile doesn't matter) guarantees the freshly-loaded program plays. Guarded by pausedRef so a
          // user pause is respected. onLoad + onFirstFrame remain as additional backstops.
          if (!pausedRef.current) void viewRef.current?.play();
          // Watchdog (tv-web's pattern): whether or not onLoad/onError ever fires, post ONE PlaybackLog
          // row ~6s later capturing the real outcome — so a stuck load still records (firstFrame/buffering).
          setTimeout(() => {
            if (gen === genRef.current && !loggedRef.current) recordLog();
          }, 6000);
        }
      } finally {
        transitioning.current = false;
        // A scrub that committed mid-transition was refused by the guard above: seek there now (it re-resolves with
        // the current track/quality options too, so it also covers a deferred parameter change).
        const pendingSeek = pendingSeekRef.current;
        pendingSeekRef.current = null;
        if (pendingSeek != null) {
          paramsDirtyRef.current = false;
          void goToRef.current(pendingSeek);
        } else if (paramsDirtyRef.current && !pausedRef.current) {
          // A track/quality change that arrived mid-transition was rejected by the guard above — replay it now so
          // the viewer's newer choice wins over whatever the finished transition installed.
          // While paused it stays deferred until Play (togglePause replays it), so the replay can't undo a Pause.
          paramsDirtyRef.current = false;
          if (currentRef.current?.kind === "PROGRAM") void goToRef.current(currentEffective());
        }
      }
    },
    [channelId, now, currentEffective],
  );
  goToRef.current = goTo;

  // mpv view events — returned as `videoEvents`, spread onto <MpvPlayerView>. currentTime is in SECONDS
  // (mpv `time-pos` — absolute media time, exactly like an HTML <video>, so the tv-web clock maps 1:1).
  const onProgress = useCallback((e: { nativeEvent: { currentTime: number; duration: number } }) => {
    const t = e.nativeEvent.currentTime;
    positionSecRef.current = t;
    // Stash the loaded file's duration — the bumper-music branch uses it for the loop-position sync (reset
    // to 0 on each music load, so a stale program duration can't leak in). Harmless for programs (unused).
    if (e.nativeEvent.duration > 0) {
      audioDurRef.current = e.nativeEvent.duration;
      // Only once the NEW program's source has loaded (barrier armed in onLoad, or anchored) — a late progress
      // event from the outgoing file must not stamp its duration onto the incoming program.
      const cur = currentRef.current;
      if (cur?.kind === "PROGRAM" && (baselineArmedRef.current || cur.baselineReady)) programDurRef.current = e.nativeEvent.duration;
    }
    lastProgressAtRef.current = Date.now(); // liveness for the resume-stall watchdog
    // Baseline (tv-web's model, mode-agnostic): the clock is `startS + offset + (currentTime −
    // playStartCurrentTime)`, so anchor playStartCurrentTime to the FIRST real position of the NEW
    // stream — wherever it actually opens (direct → the offset; HLS → 0-based or offset-based, doesn't
    // matter). ARMED only after the new source's onLoad (barrier), so a stale onProgress from the
    // outgoing stream can't anchor it. `baselineReady` guards resume-from-pause from re-anchoring.
    const loaded = currentRef.current;
    if (loaded && loaded.kind === "PROGRAM" && !loaded.baselineReady && baselineArmedRef.current) {
      loaded.playStartCurrentTime = t;
      loaded.baselineReady = true;
      baselineArmedRef.current = false;
    }
    if (!firstProgressRef.current) {
      firstProgressRef.current = true;
      console.log(`[mpv] +${Date.now() - loadStartRef.current}ms FIRST-PROGRESS t=${t.toFixed(1)}s`);
      note(`first progress t=${t.toFixed(1)}s`);
    }
  }, []);
  // onLoad = mpv `file-loaded` (parsed dims/duration): PlaybackLog + ARM the baseline barrier + "playing".
  const onLoad = useCallback(
    (e: { nativeEvent: { duration: number; width: number; height: number } }) => {
      const { width, height } = e.nativeEvent;
      console.log(`[mpv] +${Date.now() - loadStartRef.current}ms LOADED ${width}x${height}`);
      note(`loaded ${width}x${height}`);
      decodedDimsRef.current = { w: width, h: height };
      playingRef.current = true;
      // The new source is now loaded → arm baseline anchoring (the next onProgress belongs to THIS
      // stream, not the outgoing one). Skip if already anchored (same-media seek path sets it inline).
      if (currentRef.current?.kind === "PROGRAM" && !currentRef.current.baselineReady) baselineArmedRef.current = true;
      // A fresh program load: resume unless the user paused. mpv's `pause` persists across loadfile,
      // so after a bumper (which paused) the next program would paint its first frame but stay paused —
      // exactly tv-web's `tryPlay(video)` on every load. (The reload path also plays proactively now; this
      // stays as a backstop.)
      console.log(`[mpv] onLoad play? paused=${pausedRef.current}`);
      if (!pausedRef.current) void viewRef.current?.play();
      recordLog(width > 0 && height > 0 ? "playing" : "not_decoding");
      setStatus((s) => (s.buffering ? { ...s, buffering: false } : s));
    },
    [recordLog],
  );
  // onFirstFrame = mpv `playback-restart` (first painted frame after load/seek).
  const onFirstFrame = useCallback(() => {
    console.log(`[mpv] +${Date.now() - loadStartRef.current}ms FIRST-FRAME`);
    note("first frame");
    // Backstop for the persistent-pause rollover: mpv `pause` survives loadfile, so a fresh program load
    // after a bumper must un-pause. onLoad already does this, but onFirstFrame (playback-restart — the
    // first painted frame) is a second, independent hook: if a load ever paints without onLoad's play()
    // sticking, this catches it. Guarded by pausedRef so a user pause is respected.
    if (!pausedRef.current) void viewRef.current?.play();
    setStatus((s) => (s.buffering ? { ...s, buffering: false } : s));
  }, []);
  const onBuffering = useCallback((e: { nativeEvent: { buffering: boolean } }) => {
    const buffering = e.nativeEvent.buffering;
    bufferingRef.current = buffering;
    bufferingTransitionsRef.current += 1;
    console.log(`[mpv] +${Date.now() - loadStartRef.current}ms BUFFERING ${buffering}`);
    note(buffering ? "buffering" : "buffering done");
    setStatus((s) => (s.buffering === buffering ? s : { ...s, buffering }));
  }, []);
  const onError = useCallback(
    (e: { nativeEvent: { message: string } }) => {
      const message = e.nativeEvent.message;
      console.log(`[mpv] +${Date.now() - loadStartRef.current}ms ERROR ${message}`);
      note(`error: ${message}`);
      setStatus((s) => ({ ...s, loading: false, error: message || "Playback failed" }));
      recordLog("error", message);
    },
    [recordLog],
  );
  const onEnd = useCallback(
    (e: { nativeEvent: { reason: string } }) => {
      const reason = e.nativeEvent.reason;
      console.log(`[mpv] END ${reason}`);
      note(`end ${reason}`);
      if (reason !== "eof") return;
      // mpv reached the media end. `keep-open` holds the last frame and STALLS the position clock, so the
      // tick's effective time can freeze just shy of the slot end and never cross its 0.25s rollover
      // threshold — leaving playback stuck at the end of the program with no bumper (intermittent, since
      // it depends on how close the stall is to the boundary). Roll to the next slot on EOF if we're
      // within 2s of it (tv-web's `ended` handler). goTo's transitioning guard dedupes with the tick.
      const cur = currentRef.current;
      if (cur?.kind === "PROGRAM" && currentEffective() >= cur.endS - 2) void goTo(cur.endS);
    },
    [goTo, currentEffective],
  );

  // Multi-segment scrubber view — the PROGRAM you're in is the expanded middle, flanked by fixed
  // left/right peeks (prev tail + bumper, upcoming bumper + next head). Ported from tv-web.
  const buildScrubber = useCallback((effective: number, nowS: number): ScrubberView => {
    const slots = slotsRef.current;
    const behindS = Math.max(0, nowS - effective);
    const atLive = behindS < LIVE_THRESHOLD;
    const curIdx = slots.findIndex((s) => effective >= s.startS && effective < s.endS);
    const cur = curIdx >= 0 ? slots[curIdx]! : null;
    if (!cur) return { segments: [], thumbPct: 0, livePct: 100, liveVisible: false, slotPositionS: 0, atLive, behindS };
    let focus = cur;
    if (cur.slot.kind === "BUMPER") {
      let j = curIdx - 1;
      while (j >= 0 && slots[j]!.slot.kind !== "PROGRAM") j--;
      if (j >= 0) focus = slots[j]!;
      else {
        let k = curIdx + 1;
        while (k < slots.length && slots[k]!.slot.kind !== "PROGRAM") k++;
        if (k < slots.length) focus = slots[k]!;
      }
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
    return { segments, thumbPct, livePct, liveVisible, slotPositionS: effective - cur.startS, atLive, behindS };
  }, []);

  // The tick — derive effectiveTime, roll at boundaries, publish status.
  useEffect(() => {
    const id = setInterval(() => {
      const t = now();
      const wallDt = (Date.now() - lastTick.current) / 1000;
      lastTick.current = Date.now();
      const cur = currentRef.current;
      if (!cur) return;

      // Resume-stall watchdog — after unpausing, if no progress event arrived within the window the stream
      // is dead (reaped Plex session); re-establish at the same spot. Bounded: at most RESUME_MAX_RETRIES
      // consecutive reloads, reset by any real progress; then give up in a retryable paused state (never a
      // reload loop). A progress event within the window OR a re-pause = healthy → disarm.
      // While a program change (e.g. this watchdog's own reload) is still resolving, the new input hasn't had a
      // chance to play — push the deadline so each attempt gets a full window once it lands.
      if (resumeWatchRef.current && transitioning.current) resumeDeadlineRef.current = Date.now() + RESUME_STALL_MS;
      if (resumeWatchRef.current && Date.now() >= resumeDeadlineRef.current) {
        const stalledMs = Date.now() - lastProgressAtRef.current;
        if (pausedRef.current || stalledMs < RESUME_STALL_MS) {
          resumeWatchRef.current = false;
          resumeAttemptsRef.current = 0;
        } else if (resumeAttemptsRef.current < RESUME_MAX_RETRIES) {
          resumeAttemptsRef.current += 1;
          resumeDeadlineRef.current = Date.now() + RESUME_STALL_MS; // re-arm for the reload
          console.log(`[mpv] resume stalled — reload ${resumeAttemptsRef.current}/${RESUME_MAX_RETRIES}`);
          note(`resume stalled, reload ${resumeAttemptsRef.current}/${RESUME_MAX_RETRIES}`);
          void goTo(currentEffective(), { reopen: true });
          return;
        } else {
          // Give up, but leave it retryable: model as paused so Play re-arms the watchdog with a fresh budget.
          resumeWatchRef.current = false;
          pausedRef.current = true;
          void viewRef.current?.pause();
          setStatus((s) => ({ ...s, loading: false, buffering: false, paused: true, error: "Playback stopped. Press Play to retry." }));
          return;
        }
      }

      let effective: number;
      if (cur.kind === "PROGRAM") {
        effective = currentEffective();
        if (effective >= cur.endS - 0.25) {
          note("program end → roll over");
          void goTo(cur.endS);
          return;
        }
        // Backstop for mpv's keep-open EOF (it pauses on the last frame WITHOUT an END_FILE event, so the
        // clock stalls just shy of the boundary and the check above never fires — the intermittent
        // "stuck at the end, no bumper" bug). Near the slot end, if the position clock has STALLED while
        // playing (not paused/buffering) for ~1.5s, the media hit EOF → roll into the bumper.
        if (effective >= cur.endS - 10 && !pausedRef.current && !bufferingRef.current) {
          if (Math.abs(positionSecRef.current - lastPosSampleRef.current) < 0.05) stallTicksRef.current += 1;
          else stallTicksRef.current = 0;
          lastPosSampleRef.current = positionSecRef.current;
          if (stallTicksRef.current >= 3) {
            stallTicksRef.current = 0;
            note("stalled near program end → roll over");
            void goTo(cur.endS);
            return;
          }
        } else {
          stallTicksRef.current = 0;
          lastPosSampleRef.current = positionSecRef.current;
        }
        // The spinner's backstop: steady forward progress while playing means mpv isn't buffering, whatever event
        // went missing (see buffering-backstop.ts).
        const backstop = stepBufferingBackstop(bufferingBackstopRef.current, {
          pos: positionSecRef.current,
          buffering: bufferingRef.current || statusBufferingRef.current,
          paused: pausedRef.current,
          busy: transitioning.current,
          started: cur.baselineReady && firstProgressRef.current,
          transitions: bufferingTransitionsRef.current,
        });
        bufferingBackstopRef.current = backstop.state;
        if (backstop.clear) {
          note("buffering cleared (playing)");
          bufferingRef.current = false;
          setStatus((s) => (s.buffering ? { ...s, buffering: false } : s));
        }
        // Freeze detection + recovery (GitHub #31, #106). A native player can freeze mid-stream with NO event —
        // onProgress just stops: the direct-play HTTP stream dropped and mpv played out its cache into a
        // keep-open EOF, or (#30) a main-thread wedge. The JS thread + this tick keep running, so JS is the layer
        // that sees it. The first freeze posts the `stalled` PlaybackLog, then the stream is re-established at
        // the current position (bounded retries; then the retryable "Press Play" state). The resume watchdog
        // owns the window right after a manual Play, so this stands down while it's armed.
        if (!resumeWatchRef.current) {
          const now = Date.now();
          const sinceProgress = now - Math.max(lastProgressAtRef.current, freezeObserveFromRef.current);
          const step = stepFreeze(freezeRef.current, {
            now,
            busy: transitioning.current,
            sinceProgressMs: sinceProgress,
            paused: pausedRef.current,
            buffering: bufferingRef.current,
            started: cur.baselineReady && firstProgressRef.current,
          });
          freezeRef.current = step.state;
          if (step.action.log) {
            console.log(`[mpv] FREEZE detected — no progress for ${Math.round(sinceProgress / 1000)}s`);
            note(`freeze: no progress for ${Math.round(sinceProgress / 1000)}s`);
            recordLog("stalled", `frozen: no progress for ${Math.round(sinceProgress / 1000)}s (pos=${positionSecRef.current.toFixed(1)}s buffering=${bufferingRef.current})`);
          }
          if (step.action.reload) {
            console.log(`[mpv] freeze — reload ${step.state.attempts} at the current position`);
            note(`freeze reload ${step.state.attempts}`);
            void goTo(currentEffective(), { reopen: true, keepFreezeBudget: true });
            return;
          }
          if (step.action.giveUp) {
            note("freeze: gave up");
            pausedRef.current = true;
            void viewRef.current?.pause();
            setStatus((s) => ({ ...s, loading: false, buffering: false, paused: true, error: "Playback stopped. Press Play to retry." }));
            return;
          }
        }
      } else {
        if (!pausedRef.current) bumperEffRef.current += wallDt;
        effective = bumperEffRef.current;
        // Drive the ambient bumper music bed on the ONE hybrid engine (absorbs the old use-bumper-music
        // hook): DVR-derived volume fade + loop-position sync. `positionSecRef` here holds the MUSIC's
        // time-pos (the engine is playing the music during a bumper); the fade goes through the native ramp.
        if (bumperMusicActiveRef.current && !pausedRef.current) {
          const cfg = bumperMusicRef.current;
          if (cfg) {
            const bElapsed = Math.max(0, effective - cur.startS);
            const bTotal = Math.max(0, cur.endS - cur.startS);
            const targetMax = Math.max(0, Math.min(1, cfg.volume / 100));
            const v = bumperVolume(bElapsed, bTotal, cfg.fadeInMs, cfg.fadeOutMs, targetMax);
            const jumped = lastBumperElapsedRef.current == null || Math.abs(bElapsed - lastBumperElapsedRef.current) > BUMPER_SEEK_THRESHOLD;
            lastBumperElapsedRef.current = bElapsed;
            if (jumped || Math.abs(v - lastVolRef.current) >= 0.01) {
              if (lastVolRef.current < 0) void viewRef.current?.setLoop(true); // ensure loop once (fresh-mount safety)
              lastVolRef.current = v;
              void viewRef.current?.fadeVolume(v, jumped ? BUMPER_SEEK_FADE_MS : BUMPER_TICK_FADE_MS);
            }
            const dur = audioDurRef.current;
            if (dur > 0) {
              const desired = bElapsed % dur;
              if (Math.abs(positionSecRef.current - desired) > BUMPER_SEEK_THRESHOLD) void viewRef.current?.seek(desired);
            }
          }
        }
        if (effective >= cur.endS) {
          note("bumper end → roll over");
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
        // Timeline-derived bumper position, so the ambient bed seeks + fades with DVR scrubbing (mirrors tv-web).
        bumperElapsed: isBumperSlot ? Math.max(0, effective - cur.startS) : null,
        bumperTotal: isBumperSlot ? Math.max(0, cur.endS - cur.startS) : null,
        bumperKey: isBumperSlot ? String(Math.round(cur.startS)) : null,
        canRestart: cur.kind === "PROGRAM",
        scrubber: scrubberActiveRef.current ? buildScrubber(effective, t) : null,
        delivery: cur.kind === "PROGRAM" ? cur.delivery ?? null : null,
      }));
    }, 500);
    return () => clearInterval(id);
  }, [now, goTo, currentEffective, buildScrubber, recordLog]);

  // The heartbeat body lives in a ref so the interval can mount once and togglePause can fire an immediate beat.
  // playbackState from mpv. paused is checked BEFORE buffering: the engine can report buffering while paused, so
  // buffering-first would send "buffering" on a steady-state beat while paused and the server would read that as
  // active → a phantom playback.resumed. Paused-first keeps a paused player paused. (delaySeconds/positionAt keep
  // the admin Now-Watching accurate; without them every native session read as "Live" at 0:00.)
  // Snapshot for a PROBLEM play-log row's `diagnostics` (see playback-diagnostics.ts). Rebuilt each render so
  // it reads the latest closures; recordLog calls it through the ref.
  diagnosticsRef.current = () => {
    const cur = currentRef.current;
    return buildDiagnostics({
      appVersion: APP_VERSION,
      os: Platform.OS,
      osVersion: String(Platform.Version),
      kind: cur?.kind ?? null,
      effectiveS: cur ? currentEffective() : null,
      slotStartS: cur?.startS ?? null,
      slotEndS: cur?.endS ?? null,
      positionS: positionSecRef.current,
      mediaDurationS: programDurRef.current,
      offsetS: cur?.kind === "PROGRAM" ? cur.offset : null,
      paused: pausedRef.current,
      buffering: bufferingRef.current,
      transitioning: transitioning.current,
      baselineReady: cur?.kind === "PROGRAM" ? cur.baselineReady : null,
      msSinceProgress: lastProgressAtRef.current > 0 ? Date.now() - lastProgressAtRef.current : null,
      mode: cur?.mode ?? null,
      events: eventsRef.current.snapshot(sessionKey(getServerUrl(), getToken())),
    });
  };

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

  // Channel change (incl. → null on Close): release the current media + reset the clock. A non-null
  // change leaves the mounted <MpvPlayerView> and swaps its source (mpv loadfile replace) below; null
  // unmounts it (deinit → mpv teardown). The new channel's timeline (keyed query) bootstraps below.
  const prevChannelRef = useRef(channelId);
  useEffect(() => {
    if (prevChannelRef.current === channelId) return;
    prevChannelRef.current = channelId;
    swapTranscode(null);
    genRef.current++; // invalidate any in-flight goTo resolve
    currentRef.current = null;
    slotsRef.current = []; // the old channel's schedule must not resolve a program for the new one
    // Clear the last-loaded URL so a re-tune of the SAME channel after Close reloads (sets `source` →
    // remounts the view) instead of taking the "same media → seek" path against the now-unmounted view.
    currentUrlRef.current = null;
    positionSecRef.current = 0;
    transitioning.current = false;
    resumeWatchRef.current = false; // disarm the resume-stall watchdog across channel change / Close
    freezeRef.current = initialFreezeState();
    paramsDirtyRef.current = false; // a deferred track change belonged to the old channel's transition
    pendingSeekRef.current = null; // and so did a held scrub
    bumperMusicActiveRef.current = false; // no bumper bed carries across a channel change / Close
    if (!channelId) {
      eventsRef.current.clear(); // Close: a later session never inherits this one's player events
      // Close: pause + release. The view is conditionally rendered on `source`, so nulling it unmounts
      // the MpvPlayerView (deinit → mpv_terminate_destroy); pause() first halts audio so nothing leaks.
      void viewRef.current?.pause();
      setSource(null);
      // The use-tv-player HOOK stays mounted (only the view unmounts), so end the session here on Close —
      // its once-on-unmount endSession won't fire. A channel→channel change keeps the session (channel.tuned).
      void api.endSession(deviceId()).catch(() => {});
    }
    // Channel change (channelId non-null): leave the old source playing in the mounted view — bootstrap
    // swaps in the new URL below. One player, one surface, no remount (no double-audio, no re-attach).
    setStatus((s) => ({ ...s, loading: !!channelId, state: "idle", error: null, guide: null, scrubber: null, delivery: null, paused: false, canRestart: false }));
  }, [channelId]);

  // Build slots + bootstrap at live on first load.
  useEffect(() => {
    if (!timeline.data) return;
    // Anchor to when the response arrived: a cached timeline's serverTime is as old as the fetch.
    clockOffset.current = new Date(timeline.data.serverTime).getTime() - timeline.dataUpdatedAt;
    slotsRef.current = timeline.data.slots.map((slot) => {
      const startS = new Date(slot.startsAt).getTime() / 1000;
      return { slot, startS, endS: startS + slot.durationSeconds };
    });
    if (currentRef.current !== null || hold) return;
    if (slotsRef.current.length > 0) {
      void goTo(now());
      return;
    }
    // Nothing scheduled: stop the previous channel's source and settle as off-air instead of loading forever.
    void viewRef.current?.pause();
    setSource(null);
    currentUrlRef.current = null;
    setStatus((s) => ({ ...s, loading: false, buffering: false, canRestart: false, error: "Nothing is scheduled on this channel right now." }));
  }, [timeline.data, timeline.dataUpdatedAt, goTo, now, hold]);

  // Re-resolve the current program at the same spot on a quality/audio/subtitle change. If a transition (e.g. a
  // freeze recovery) is in flight, goTo would reject it — mark it so goTo replays it once that finishes.
  useEffect(() => {
    if (currentRef.current?.kind !== "PROGRAM") return;
    if (transitioning.current) paramsDirtyRef.current = true;
    else void goTo(currentEffective());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey]);

  const controls = useMemo(
    () => ({
      togglePause: () => {
        const cur = currentRef.current;
        if (cur?.kind === "PROGRAM") {
          // Toggle off the ACTUAL pause state. Using `playingRef` here was the bug: it's set true on load
          // and never cleared, so this always took the pause branch — pressing play/pause again just
          // re-paused and never resumed (only a seek resumed, because goTo explicitly calls play()).
          if (pausedRef.current) {
            note("play");
            void viewRef.current?.play();
            pausedRef.current = false;
            // Arm the resume-stall watchdog with a FRESH retry budget — a manual Play is always a new try
            // (this is also the recovery path from a "Playback stopped" give-up).
            resumeWatchRef.current = true;
            resumeDeadlineRef.current = Date.now() + RESUME_STALL_MS;
            resumeAttemptsRef.current = 0;
            freezeRef.current = initialFreezeState(); // a manual Play also restores the freeze-reload budget
            if (paramsDirtyRef.current && !transitioning.current) {
              // A track/quality change deferred while paused mid-transition — apply it now that we play again.
              paramsDirtyRef.current = false;
              void goTo(currentEffective());
            }
          } else {
            note("pause");
            void viewRef.current?.pause();
            pausedRef.current = true;
            pauseSeqRef.current++;
            resumeWatchRef.current = false; // disarm while paused
          }
        } else {
          pausedRef.current = !pausedRef.current;
          // If this bumper is playing music on the single engine, pause/resume it with the channel.
          if (bumperMusicActiveRef.current) {
            if (pausedRef.current) void viewRef.current?.pause();
            else void viewRef.current?.play();
          }
        }
        // On resume, clear a prior "Playback stopped" so pressing Play dismisses it immediately.
        setStatus((s) => ({ ...s, paused: pausedRef.current, error: pausedRef.current ? s.error : null }));
        // Immediate heartbeat so playback.paused/resumed lands in ~ms (mpv toggles pause imperatively, no event).
        beatRef.current();
      },
      jumpToLive: () => {
        pendingSeekRef.current = null;
        void goTo(now());
      },
      seekBy: (seconds: number) => void goTo(currentEffective() + seconds),
      // Absolute seek (the debounced scrubber's single commit) — same agnostic goTo as seekBy.
      // A commit during a transition is held and replayed when it finishes, rather than dropped by goTo's guard.
      seekTo: (target: number) => {
        if (transitioning.current) pendingSeekRef.current = target;
        else void goTo(target);
      },
      // Read-only helpers for the scrubber PREVIEW (no seek): current position, scrub bounds, and a
      // scrubber view computed at an arbitrary target time.
      currentEffective: () => currentEffective(),
      floor: () => slotsRef.current[0]?.startS ?? now(),
      liveEdge: () => now(),
      previewScrubber: (target: number) => buildScrubber(target, now()),
      restart: () => {
        const target = restartTarget(currentRef.current, now());
        if (target == null) return;
        // Restart replaces a scrub commit held mid-transition, so it lands once the transition finishes.
        if (transitioning.current) pendingSeekRef.current = target;
        else {
          pendingSeekRef.current = null;
          void goTo(target);
        }
      },
    }),
    [goTo, now, currentEffective, buildScrubber],
  );

  const videoEvents = useMemo(
    () => ({ onLoad, onFirstFrame, onProgress, onBuffering, onError, onEnd }),
    [onLoad, onFirstFrame, onProgress, onBuffering, onError, onEnd],
  );

  return { viewRef, source, startTime, mode, dynamicRange, subtitle, audioAid, videoEvents, status, controls, tracks, titleOf };
}
