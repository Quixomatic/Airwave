import type { ViewProps } from "react-native";

export type MpvContentFit = "contain" | "cover" | "fill";

/** Fired once per media once mpv has parsed the header (duration + dimensions known). */
export interface MpvLoadEvent {
  duration: number; // seconds (0 if unknown)
  width: number;
  height: number;
}

/** Playback position tick (mpv `time-pos`), in seconds. */
export interface MpvProgressEvent {
  currentTime: number;
  /** The loaded file's duration in seconds (0 if unknown). Used by the audio-only bumper bed to derive its
   *  loop position; the video program clock ignores it. */
  duration: number;
}

/** mpv `paused-for-cache` — true = stalled waiting on the network buffer. */
export interface MpvBufferingEvent {
  buffering: boolean;
}

export interface MpvErrorEvent {
  message: string;
}

export interface MpvEndEvent {
  /** mpv end-file reason: "eof" | "stop" | "error" | "redirect" | "unknown". */
  reason: string;
}

export interface MpvTrack {
  id: number; // mpv track id (aid/sid)
  type: "audio" | "sub" | "video";
  title?: string;
  lang?: string;
  codec?: string;
}

export interface MpvTracksEvent {
  audio: MpvTrack[];
  subtitle: MpvTrack[];
}

/** Native-event envelope Expo wraps view events in. */
type Native<T> = { nativeEvent: T };

export interface MpvPlayerViewProps extends ViewProps {
  /** Media URL. `null`/omitted stops + releases the current file. */
  source?: string | null;
  /**
   * Initial start position in **seconds** — mpv opens the file AT this offset via `loadfile … start=<t>`
   * (an ffmpeg-estimated byte-range seek, NOT a play-from-0-then-seek). This is the fix libVLC couldn't do.
   */
  startTime?: number;
  /**
   * Content mode for the current `source` (default `"video"`). `"audio"` = an audio-only load (the bumper
   * music bed / a radio track): mpv decodes no video track and draws no cover art to the surface, and the
   * load starts SILENT so JS can fade it in. It's applied per-load (set it alongside `source`), so the ONE
   * engine plays program video and bumper/radio audio sequentially with no second instance. See
   * `.plans/mpv-hybrid-core.md`.
   */
  mode?: "video" | "audio";
  /**
   * The current program's dynamic range, from the server's `guide.hdr` (`"hdr"` when HDR10/Dolby Vision/HLG,
   * `"sdr"` otherwise). Set alongside `source`. **Android** uses it to pick the mpv video output UP FRONT at
   * load (`mediacodec_embed` for HDR passthrough vs `gpu-next`/`gpu` for SDR) — no first-frame detection, no
   * re-open. Omit it (or leave it unset) for bumper/audio-only loads so the VO is left untouched. **iOS/tvOS**
   * accept it but ignore it (they drive HDR via their own display-criteria path). See
   * `.plans/android-hdr-vo-predetect.md`.
   */
  dynamicRange?: "hdr" | "sdr";
  /**
   * Whether the panel is HDR-capable (from the client's display probe). Plumbed for a future display-gated VO
   * decision (HDR content on an SDR panel → tone-map on `gpu-next`); **not yet consulted** on any platform.
   */
  supportsHdr?: boolean;
  /** `true` = paused. */
  paused?: boolean;
  muted?: boolean;
  /** 0..100 */
  volume?: number;
  contentFit?: MpvContentFit;
  /** mpv audio track id (`aid`). `-1` = auto. */
  audioTrack?: number;
  /** mpv subtitle track id (`sid`). `-1` = none. */
  subtitleTrack?: number;
  /**
   * The subtitle mpv draws for the current `source` (the server's delivery instruction): track `subtitleSid` of
   * the file, after loading the sidecar `subtitleFile` when given (it becomes that track). `0`/omitted = none.
   * Set alongside `source`: it rides the load as per-file `loadfile` options, so the next file starts without
   * it. Changing it while the source stays the same switches in place (no reload; a sidecar is downloaded, then
   * selected only if it's still the latest choice). Audio-only loads ignore it.
   */
  subtitleSid?: number;
  subtitleFile?: string | null;
  /**
   * How subtitles mpv draws look: mpv `sub-*` property/value pairs (size, color, border style, position, ASS
   * override). Applied at setup and live on every change, so the subtitle on screen restyles with no reload.
   * Only appearance properties are applied (never `sub-auto` or track selection). Burned-in subtitles are part of the video and can't change.
   */
  subtitleStyle?: Record<string, string>;
  /**
   * The audio track mpv plays for the current `source` (the server's delivery instruction): track `audioAid` of the
   * file, `0`/omitted = mpv's own choice. Set alongside `source`: it rides the load as a per-file `loadfile` option
   * (`aid=N`, else `aid=auto`), so the next file never inherits it. Changing it while the source stays the same
   * switches in place. Audio-only loads ignore it. Prefer this to `audioTrack`, which sets mpv's global `aid`.
   */
  audioAid?: number;
  /**
   * Audio channel handling (mpv `audio-channels`). `"auto"` (default) uses the full negotiated route —
   * real 5.1/7.1 LPCM to an AVR/soundbar; `"stereo"` forces a fold-down. Applied at init and switchable
   * live (the caller reloads the current program for a switch to take effect).
   */
  audioMode?: "auto" | "stereo";
  /** Extra mpv options applied at init, e.g. `{ "cache": "yes", "hwdec": "videotoolbox" }`. */
  options?: Record<string, string>;
  /**
   * **iOS only, opt-in (default off).** Lets the system show this view's video in picture in picture, including
   * starting it automatically when the app goes to the background mid-playback. Needs the app's `audio` background
   * mode. Inert on tvOS and Android (Android picture in picture belongs to the app's activity).
   */
  pictureInPicture?: boolean;
  /**
   * **iOS only, opt-in (default off).** Keep the audio playing while the app is in the background: the video track
   * is dropped while hidden (unless picture in picture shows it) and restored on return. Needs the app's `audio`
   * background mode. Inert on tvOS and Android.
   */
  backgroundPlayback?: boolean;
  /**
   * **iOS only.** The pause state the picture in picture window shows, when the caller's playback clock differs from
   * the engine (e.g. the engine is paused on purpose while the channel keeps playing). Omit to follow the engine.
   */
  pictureInPicturePaused?: boolean;
  /**
   * **Android only, opt-in (default off).** Apply the video surface's size changes one at a time, newest only. A
   * rotation and a layout change resize the surface back to back, and without this an older size can reach mpv last
   * (cropped or squashed video until the next resize). Set it once, when the view mounts: switching it on a mounted
   * view doesn't take over a size already on its way to mpv. Not read on iOS or tvOS; pass it on Android only.
   */
  latestSurfaceSize?: boolean;
  /**
   * **Android only, opt-in (default off).** When the view goes away, free mpv only after the surface teardown and any
   * property writes still in flight have finished (each wait capped at a few seconds, off the main thread). Without
   * it a write can reach mpv after it was freed, which crashes the app when the player closes mid-load. Set it once,
   * when the view mounts. Not read on iOS or tvOS; pass it on Android only.
   */
  orderedTeardown?: boolean;

  onLoad?: (e: Native<MpvLoadEvent>) => void;
  onFirstFrame?: (e: Native<Record<string, never>>) => void;
  onProgress?: (e: Native<MpvProgressEvent>) => void;
  onBuffering?: (e: Native<MpvBufferingEvent>) => void;
  onTracks?: (e: Native<MpvTracksEvent>) => void;
  onError?: (e: Native<MpvErrorEvent>) => void;
  onEnd?: (e: Native<MpvEndEvent>) => void;
  /** Picture in picture started or stopped (`error` when it failed to start). iOS only. */
  onPictureInPictureChange?: (e: Native<MpvPictureInPictureChangeEvent>) => void;
  /** A control in the picture in picture window: play/pause (not applied: call play()/pause()), or "restore" (back to the app). */
  onPictureInPictureCommand?: (e: Native<MpvPictureInPictureCommandEvent>) => void;
}

export interface MpvPictureInPictureChangeEvent {
  active: boolean;
  error?: string;
}

export interface MpvPictureInPictureCommandEvent {
  command: "play" | "pause" | "restore";
}

export interface MpvPlayerViewRef {
  /** Resume playback. */
  play: () => Promise<void>;
  /** Pause playback. */
  pause: () => Promise<void>;
  /** Absolute seek in **seconds**. mpv estimates the byte position → fast even on un-indexed MKV. */
  seek: (seconds: number) => Promise<void>;
  /** Reopen the current source at `startTime` seconds (a fresh load of the same URL). Use it to replace a dead
   *  network input — after a stream ended early, a `seek` alone doesn't reconnect. */
  reload: (startTime: number) => Promise<void>;
  /** Smoothly ramp the volume to 0..1 over `durationMs` — a native 60fps fade (one bridge call). For the
   *  bumper music bed's fade in/out. Audio-only loads start silent, so this is how they become audible. */
  fadeVolume: (target: number, durationMs: number) => Promise<void>;
  /** Loop the current file at EOF (mpv `loop-file`) — the ambient bumper bed / looping radio. A video load
   *  resets this, so it never bleeds into a program. */
  setLoop: (loop: boolean) => Promise<void>;
  /** Playback speed (1.0 = normal — mpv `speed`). */
  setRate: (rate: number) => Promise<void>;
  /** Queue a track AFTER the current one for GAPLESS handoff (radio). Call after a `source` load. */
  append: (url: string, startTime?: number) => Promise<void>;
  /** Start picture in picture now, when the `pictureInPicture` prop is on and it's possible. iOS only; no-op elsewhere. */
  startPictureInPicture: () => Promise<void>;
  /** Leave picture in picture. iOS only; no-op elsewhere. */
  stopPictureInPicture: () => Promise<void>;
}
