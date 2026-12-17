import { MpvPlayerView, mpvDisplay } from "@airwave/mpv-player";
import { Maximize2, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { setStatusBarHidden } from "expo-status-bar";

import { TvPressable as Pressable } from "@/components/tv-pressable";
import { cs, scaled } from "@/features/guide/layout";
import { useGuide } from "@/hooks/queries";
import { api } from "@/lib/api";
import { useAudioMode } from "@/lib/audio-pref";
import { LAYER, onInputActivity, useKeyLayer } from "@/lib/input";
import { useMpvSubtitleStyle } from "@/lib/subtitle-style";
import { C } from "@/lib/theme";

import { BumperCard } from "./bumper-card";
import { ChannelNumberEntry } from "./channel-number-entry";
import { Ctx, type Layout, type PlayerCtx } from "./player-ctx";
import { useTvPlayer } from "./use-tv-player";
import { accentForChannel, FullChrome } from "./watch";

/**
 * The persistent player, ported from tv-web's `player-context.tsx`. Playback lives at the root so it
 * survives guide↔watch navigation: tuning plays `full`-screen, Back drops to a `mini` feed docked in
 * the guide's featured-panel slot (still playing), Close stops it. One video, repositioned between
 * full and the slot. (Increment 1 — the full feature panel / surf / number entry mount here next.)
 */
export { usePlayer } from "./player-ctx";

const MINI_IDLE_FULLSCREEN_MS = 60_000;

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [activeChannelId, setActive] = useState<string | null>(null);
  const [playingChannelId, setPlaying] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("off");
  const [miniFocused, setMiniFocused] = useState(false);
  const [miniSel, setMiniSel] = useState<0 | 1>(0);
  const [miniSlot, setMiniSlot] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  const tune = useCallback((channelId: string) => {
    setActive(channelId);
    setPlaying(channelId);
    setLayout("full");
    setMiniFocused(false);
  }, []);
  const goFull = useCallback(() => {
    setLayout("full");
    setMiniFocused(false);
  }, []);
  const goMini = useCallback(() => {
    setLayout("mini");
    setMiniFocused(false);
  }, []);
  const stop = useCallback(() => {
    setActive(null);
    setPlaying(null);
    setLayout("off");
    setMiniFocused(false);
  }, []);
  const focusMini = useCallback(() => {
    setMiniFocused(true);
    setMiniSel(0);
  }, []);
  const blurMini = useCallback(() => setMiniFocused(false), []);
  const miniMove = useCallback((dir: -1 | 1) => setMiniSel((s) => (s + dir < 0 ? 0 : s + dir > 1 ? 1 : ((s + dir) as 0 | 1))), []);
  const miniActivate = useCallback(() => {
    if (miniSel === 0) goFull();
    else stop();
  }, [miniSel, goFull, stop]);

  // CH▲/▼ — step the ordered lineup by one, clamped, behind an in-flight lock (a change remounts the
  // host; the lock stops rapid presses thrashing the reload). Released when the new channel plays.
  const { data: guide } = useGuide(180);
  const lineup = useMemo(() => [...(guide?.channels ?? [])].sort((a, b) => a.number - b.number), [guide]);
  const lineupRef = useRef(lineup);
  lineupRef.current = lineup;
  const playingRef = useRef(playingChannelId);
  playingRef.current = playingChannelId;
  const chLock = useRef(false);
  const chLockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releaseChannelLock = useCallback(() => {
    chLock.current = false;
    if (chLockTimer.current) clearTimeout(chLockTimer.current);
  }, []);
  const channelStep = useCallback(
    (dir: 1 | -1) => {
      if (chLock.current) return;
      const list = lineupRef.current;
      const idx = list.findIndex((c) => c.id === playingRef.current);
      if (idx < 0) return;
      const target = list[idx + dir];
      if (!target) return;
      chLock.current = true;
      if (chLockTimer.current) clearTimeout(chLockTimer.current);
      chLockTimer.current = setTimeout(() => (chLock.current = false), 5000);
      tune(target.id);
    },
    [tune],
  );

  // Mini-player idle → auto-expand to full after a stretch of no input (tv-web parity: on a TV the
  // screensaver would otherwise blank everything but the tiny video). Reset on ANY input — a dispatched
  // key OR a touch: both flow through `onInputActivity` (keys via `dispatchKey`, touch via the root
  // `onTouchStart` in `app/_layout`). Only armed while docked in the mini feed.
  useEffect(() => {
    if (layout !== "mini") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(goFull, MINI_IDLE_FULLSCREEN_MS);
    };
    reset();
    const unsub = onInputActivity(reset);
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [layout, goFull]);

  const value = useMemo<PlayerCtx>(
    () => ({ activeChannelId, playingChannelId, layout, miniFocused, miniSel, tune, goFull, goMini, stop, focusMini, blurMini, miniMove, miniActivate, channelStep, setMiniSlot }),
    [activeChannelId, playingChannelId, layout, miniFocused, miniSel, tune, goFull, goMini, stop, focusMini, blurMini, miniMove, miniActivate, channelStep],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Global channel-number entry + CH▲/▼ (guide + full player). */}
      <ChannelNumberEntry />
      {/* One persistent PlayerHost — never unmounted (that leaks the native VLC player). Channel
          changes + Close flow through channelId (null = released/idle), not a remount. */}
      <PlayerHost
        channelId={activeChannelId}
        layout={layout}
        miniFocused={miniFocused}
        miniSel={miniSel}
        miniSlot={miniSlot}
        onFocusMini={focusMini}
        onBack={goMini}
        onGoFull={goFull}
        onClose={stop}
        onPlaying={releaseChannelLock}
      />
    </Ctx.Provider>
  );
}

function PlayerHost({
  channelId,
  layout,
  miniFocused,
  miniSel,
  miniSlot,
  onFocusMini,
  onBack,
  onGoFull,
  onClose,
  onPlaying,
}: {
  channelId: string | null;
  layout: Layout;
  miniFocused: boolean;
  miniSel: 0 | 1;
  miniSlot: { x: number; y: number; width: number; height: number } | null;
  onFocusMini: () => void;
  onBack: () => void;
  onGoFull: () => void;
  onClose: () => void;
  onPlaying: () => void;
}) {
  const { width: vw, height: vh } = useWindowDimensions();
  const { data: guide } = useGuide(180);
  const channel = guide?.channels.find((c) => c.id === channelId);
  const accent = accentForChannel(channel);
  const [quality, setQuality] = useState("original");
  const [audioStreamId, setAudioStreamId] = useState<string | undefined>(undefined);
  // A subtitle pick (Off included) lasts for the channel session; a new channel starts again from the user's language
  // preference, which the server applies while nothing is picked.
  const [subPick, setSubPick] = useState<{ channelId: string | null; id: string } | null>(null);
  const subtitleStreamId = subPick && subPick.channelId === channelId ? subPick.id : undefined;
  // The match above keeps a stale pick out of the first render on a new channel; this drops it, so coming back to a
  // channel (or closing and retuning it) is a new session too.
  useEffect(() => setSubPick(null), [channelId]);
  // Device audio-output pref (Settings → Audio). Reactive: flipping it reloads the current program with
  // the new mpv `audio-channels` (see useTvPlayer's reload key + the MpvPlayerView `audioMode` prop).
  const audioMode = useAudioMode();
  const subtitleStyle = useMpvSubtitleStyle();
  // The panel's HDR capability (Android Display probe; null off Android → false). A device constant, staged
  // for the future display-gated VO decision — the native side stores but doesn't yet consult it.
  const supportsHdr = useMemo(() => mpvDisplay.getInfo()?.hdr ?? false, []);
  const [qualities, setQualities] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    api.qualities().then((r) => setQualities(r.qualities)).catch(() => {});
  }, []);
  // Only build the scrubber when full-screen (the feature panel is the only consumer) — skip the per-tick
  // work while a mini feed is docked / off.
  const tv = useTvPlayer(channelId, { quality, audioStreamId, subtitleStreamId, audioMode }, layout === "full");
  const { status } = tv;
  // What's on is what the server said it showed: the track it carried the choice onto on a later program, or the one
  // the language preference turned on before any pick. An older server names no track, so fall back to the pick while
  // it's one of this program's tracks.
  const subtitleOn =
    subtitleStreamId === "off"
      ? undefined
      : (status.delivery?.subtitleStreamId ??
        (subtitleStreamId && tv.tracks.subtitle.some((t) => t.id === subtitleStreamId) ? subtitleStreamId : undefined));
  // The audio that's on: the pick while it's one of this program's tracks, else the track the audio language preference
  // chose (Default when the file plays its own audio).
  const audioOn =
    audioStreamId && tv.tracks.audio.some((t) => t.id === audioStreamId)
      ? audioStreamId
      : status.delivery?.audio?.source === "preference"
        ? status.delivery.audio.streamId
        : undefined;

  // The remote's dedicated PLAY/PAUSE button (Apple TV Siri remote; any media remote) toggles the playing
  // channel. Routed through the SAME centralized zoned dispatcher as every other key: a top-priority layer
  // (above the chrome / surf / picker / mini layers) that claims ONLY `playPause` and lets every other key
  // fall through untouched — so it works in every sub-state and in the mini feed, without a side channel.
  // Active only while something is actually playing (togglePause handles both program + bumper).
  useKeyLayer({
    id: "media-play-pause",
    priority: LAYER.MODAL + 1,
    active: status.state === "program" || status.state === "bumper",
    onKey(e) {
      if (e.key !== "playPause") return false;
      tv.controls.togglePause();
      return true;
    },
  });

  // Ambient music bed under bumpers (§7.14 Phase B) now plays on the SINGLE hybrid engine, driven inside
  // useTvPlayer (source swaps to the music track in audio mode during a bumper; the fade is DVR-derived).
  // No second libmpv instance ⇒ no AVAudioSession contention with the video's 5.1. See .plans/mpv-hybrid-core.md.

  // Release the CH▲/▼ lock once this channel is actually showing content.
  useEffect(() => {
    if (!status.loading && (status.state === "program" || status.state === "bumper")) onPlaying();
  }, [status.state, status.loading, onPlaying]);

  const full = layout === "full";

  // Hide the iPad status bar (time/battery/etc.) during full-screen playback for a clean 10-foot frame;
  // restore it in mini/off. Imperative so it doesn't fight the root <StatusBar style="light" />.
  useEffect(() => {
    setStatusBarHidden(full, "fade");
  }, [full]);
  // full → fill the screen; mini + docked → the featured slot; mini with no slot (e.g. on Settings,
  // where the guide's dock is unmounted) → hidden (audio keeps playing), matching tv-web.
  const hiddenMini = { x: vw - vw * 0.42, y: 80, width: vw * 0.42, height: (vw * 0.42 * 9) / 16 };
  const target = full
    ? { x: 0, y: 0, width: vw, height: vh, radius: 0, opacity: 1 }
    : miniSlot
      ? { ...miniSlot, radius: 14, opacity: 1 }
      : { ...hiddenMini, radius: 14, opacity: 0 };

  // NO animation (deliberate — James's call): the mini↔full transition jumps instantly. A
  // Reanimated-animated container SIZE doesn't drive RN's real layout pass, and libVLC's native surface
  // only (re)binds on a real layout — so the animation left the video decoded-but-unpainted until a
  // manual resize. Plain style = a real layout on every change = the surface attaches + repaints.
  return (
    <View
      style={{ position: "absolute", overflow: "hidden", backgroundColor: "#000", zIndex: full ? 50 : 15, left: target.x, top: target.y, width: target.width, height: target.height, borderRadius: target.radius, opacity: target.opacity }}
      pointerEvents={layout === "off" ? "none" : "auto"}
    >
      {/* Mount ON DEMAND (only when there's a source), not always: an always-mounted view is created
          while hidden/tiny at app start, so its native surface attaches to that bad frame and never
          re-attaches to full (decodes but never paints). Rendering only when a source exists mounts it
          fresh + visible at the current (full) size → the surface attaches correctly. It stays mounted
          across channel changes (source just swaps) and unmounts on Close (clean teardown). absoluteFill
          pins it to the container's exact bounds (the container size comes from a Reanimated style,
          which doesn't drive flex layout). */}
      {tv.source != null && (
        // Subtitles OFF by default: mpv otherwise auto-selects the embedded/forced sub track (sid=auto). A picked
        // subtitle comes from the server's instruction: a track (or sidecar) mpv draws on a direct play, passed per
        // file as subtitleSid/subtitleFile; otherwise Plex burns it into a transcode and mpv shows none.
        <MpvPlayerView ref={tv.viewRef} source={tv.source} startTime={tv.startTime} mode={tv.mode} dynamicRange={tv.dynamicRange} supportsHdr={supportsHdr} audioMode={audioMode} subtitleSid={tv.subtitle.sid} subtitleFile={tv.subtitle.file} subtitleStyle={subtitleStyle} audioAid={tv.audioAid} options={{ sid: "no", "sub-auto": "no" }} {...tv.videoEvents} style={StyleSheet.absoluteFill} contentFit={full ? "contain" : "cover"} />
      )}

      {/* bumper interstitial — full (blurred art + big title + donut) or compact (mini feed) */}
      {status.state === "bumper" && status.guide && channelId && (
        <BumperCard channelId={channelId} guide={status.guide} remaining={status.bumperRemaining} total={status.bumperTotal} accent={accent} compact={!full} paused={status.paused} />
      )}

      {status.loading && status.state !== "bumper" && (
        <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }} pointerEvents="none">
          <ActivityIndicator color="#fff" size={full ? "large" : "small"} />
        </View>
      )}

      {full && (
        <FullChrome
          channel={channel}
          player={tv}
          quality={quality}
          audioStreamId={audioOn}
          subtitleStreamId={subtitleOn}
          qualities={qualities}
          onSelectQuality={setQuality}
          onSelectAudio={setAudioStreamId}
          onSelectSub={(id) => setSubPick(id ? { channelId, id } : null)}
          onBack={onBack}
        />
      )}

      {/* mini: tap to focus; two buttons when focused. The green "to focus" banner is a TV-remote
          affordance (the LG green button) — hidden on iPad/touch, where you just tap to focus. */}
      {layout === "mini" && !miniFocused && (
        <Pressable style={{ position: "absolute", inset: 0 }} focusable={!Platform.isTV} onPress={onFocusMini}>
          {Platform.isTV && <GreenHint />}
        </Pressable>
      )}
      {layout === "mini" && miniFocused && (
        <View style={scaled({ position: "absolute", inset: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18, backgroundColor: "rgba(6,10,20,0.55)" })}>
          <MiniButton label="Full screen" icon={<Maximize2 size={cs(26)} color={miniSel === 0 ? "#06121f" : "#dfe4ec"} />} selected={miniSel === 0} accent={accent} onPress={onGoFull} />
          <MiniButton label="Close" icon={<X size={cs(26)} color={miniSel === 1 ? "#06121f" : "#dfe4ec"} />} selected={miniSel === 1} accent={accent} onPress={onClose} />
        </View>
      )}
    </View>
  );
}

/** "press ▭ to focus" — the LG green button drawn as its physical shape (a wide thin rounded bar). */
function GreenHint() {
  return (
    <View style={scaled({ position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, paddingTop: 7, paddingBottom: 8, backgroundColor: "rgba(6,10,20,0.5)" })}>
      <Text style={scaled({ fontSize: 12, fontWeight: "600", color: "#e6eaf1" })}>Hold OK, or ▲ from the top, to focus</Text>
    </View>
  );
}

function MiniButton({ label, icon, selected, accent, onPress }: { label: string; icon: React.ReactNode; selected: boolean; accent: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} focusable={!Platform.isTV} style={scaled({ alignItems: "center", gap: 8 })}>
      <View style={scaled({ width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center", backgroundColor: selected ? accent : "rgba(30,41,59,0.85)" })}>{icon}</View>
      <Text style={scaled({ fontSize: 14, fontWeight: "600", color: selected ? "#f1f5f9" : "#94a3b8" })}>{label}</Text>
    </Pressable>
  );
}
