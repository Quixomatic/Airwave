import { MpvPlayerView, mpvDisplay } from "@airwave/mpv-player";
import * as ScreenOrientation from "expo-screen-orientation";
import { DeviceMotion } from "expo-sensors";
import { setStatusBarHidden } from "expo-status-bar";
import { ArrowLeft, Maximize, Pause, Play, Radio, Tv, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGuide } from "@/hooks/queries";
import type { GuideChannel } from "@/lib/api";
import { useAudioMode } from "@/lib/audio-pref";
import { useMpvSubtitleStyle } from "@/lib/subtitle-style";

import { accentForChannel } from "./accent";
import { postureFromGravity } from "./posture";
import { BumperCard } from "./bumper-card";
import { Ctx, type Layout, type PlayerCtx } from "./player-ctx";
import { useTvPlayer } from "./use-tv-player";

export { usePlayer } from "./player-ctx";

type Rect = { x: number; y: number; width: number; height: number };
type Facing = "portrait" | "landscape";

/**
 * The persistent player, as in tv-native: one PlayerHost and one mpv view at the root for the whole app. Tuning from
 * the guide plays in the docked (mini) player above the grid; full screen is landscape. The view is never remounted
 * between the two, so changing layout never reloads the stream: only its frame moves.
 *
 * Rotation: while a channel plays, the screen follows the phone, so turning it sideways goes full screen and turning
 * it back returns to the guide. The full-screen and exit buttons lock the matching orientation until the phone is
 * physically turned that way, then hand control back to the sensor. With the system rotation lock on, only the
 * buttons rotate. Nothing playing keeps the app in portrait.
 */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [activeChannelId, setActive] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("off");
  const [miniSlot, setMiniSlot] = useState<Rect | null>(null);
  const forced = useRef<Facing | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const force = useCallback((facing: Facing) => {
    forced.current = facing;
    void ScreenOrientation.lockAsync(facing === "landscape" ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  const tune = useCallback((channelId: string) => {
    setActive(channelId);
    setLayout((l) => (l === "full" ? "full" : "mini"));
  }, []);
  const goFull = useCallback(() => {
    setLayout("full");
    force("landscape");
  }, [force]);
  const goMini = useCallback(() => {
    setLayout("mini");
    force("portrait");
  }, [force]);
  // Child effects run before this provider's, so by the time the effect below sees null, the player's channel-change
  // cleanup has already sent its requests with the session that was current.
  const releaseWaiters = useRef<(() => void)[]>([]);
  const stop = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (activeRef.current === null) return resolve();
        releaseWaiters.current.push(resolve);
        setActive(null);
        setLayout("off");
      }),
    [],
  );
  useEffect(() => {
    if (activeChannelId !== null) return;
    for (const resolve of releaseWaiters.current.splice(0)) resolve();
  }, [activeChannelId]);
  const miniSlotRef = useRef(miniSlot);
  miniSlotRef.current = miniSlot;
  const noop = useCallback(() => {}, []);

  // Android's Back leaves full screen for the guide, the same as the on-screen arrow: the player is an overlay, not a
  // route, so without this Back would act on the screen underneath (or exit the app).
  useEffect(() => {
    if (layout !== "full") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      goMini();
      return true;
    });
    return () => sub.remove();
  }, [layout, goMini]);

  // Nothing playing → portrait. Playing with no forced lock → follow the phone.
  useEffect(() => {
    if (layout === "off") {
      forced.current = null;
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    } else if (!forced.current) {
      void ScreenOrientation.unlockAsync().catch(() => {});
    }
    setStatusBarHidden(layout === "full", "fade");
  }, [layout]);

  // Release a button's lock once the phone is physically turned the same way, so turning it back works again.
  useEffect(() => {
    if (layout === "off") return;
    DeviceMotion.setUpdateInterval(400);
    const sub = DeviceMotion.addListener(({ accelerationIncludingGravity }) => {
      const want = forced.current;
      if (!want) return;
      if (postureFromGravity(accelerationIncludingGravity) === want) {
        forced.current = null;
        void ScreenOrientation.unlockAsync().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [layout]);

  // Follow the screen's orientation while unlocked: sideways → full screen, upright → the guide.
  useEffect(() => {
    const sub = ScreenOrientation.addOrientationChangeListener(({ orientationInfo }) => {
      if (forced.current || layoutRef.current === "off") return;
      const o = orientationInfo.orientation;
      const landscape = o === ScreenOrientation.Orientation.LANDSCAPE_LEFT || o === ScreenOrientation.Orientation.LANDSCAPE_RIGHT;
      // Only from the guide: with another screen on top (no slot), playback stays docked off-screen.
      if (landscape && layoutRef.current === "mini" && miniSlotRef.current) setLayout("full");
      else if (!landscape && layoutRef.current === "full") setLayout("mini");
    });
    return () => ScreenOrientation.removeOrientationChangeListener(sub);
  }, []);

  const { data: guide } = useGuide(180);
  const lineup = useMemo(() => [...(guide?.channels ?? [])].sort((a, b) => a.number - b.number), [guide]);
  const lineupRef = useRef(lineup);
  lineupRef.current = lineup;
  const activeRef = useRef(activeChannelId);
  activeRef.current = activeChannelId;
  const channelStep = useCallback(
    (dir: 1 | -1) => {
      const list = lineupRef.current;
      const idx = list.findIndex((c) => c.id === activeRef.current);
      const target = idx < 0 ? undefined : list[idx + dir];
      if (target) tune(target.id);
    },
    [tune],
  );

  const value = useMemo<PlayerCtx>(
    () => ({ activeChannelId, playingChannelId: activeChannelId, layout, miniFocused: false, miniSel: 0, tune, goFull, goMini, stop, focusMini: noop, blurMini: noop, miniMove: noop, miniActivate: noop, channelStep, setMiniSlot }),
    [activeChannelId, layout, tune, goFull, goMini, stop, noop, channelStep],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <PlayerHost channelId={activeChannelId} layout={layout} miniSlot={miniSlot} channel={lineup.find((c) => c.id === activeChannelId)} onGoFull={goFull} onGoMini={goMini} onClose={stop} />
    </Ctx.Provider>
  );
}

function PlayerHost({ channelId, layout, miniSlot, channel, onGoFull, onGoMini, onClose }: { channelId: string | null; layout: Layout; miniSlot: Rect | null; channel?: GuideChannel; onGoFull: () => void; onGoMini: () => void; onClose: () => void }) {
  const { width: vw, height: vh } = useWindowDimensions();
  const accent = accentForChannel(channel);
  const audioMode = useAudioMode();
  const subtitleStyle = useMpvSubtitleStyle();
  const supportsHdr = useMemo(() => mpvDisplay.getInfo()?.hdr ?? false, []);
  const full = layout === "full";
  const tv = useTvPlayer(channelId, { quality: "original", audioMode }, full);
  const { status } = tv;

  // Full fills the screen; mini sits in the slot the guide measured, or hides (audio keeps playing) while the guide
  // isn't on screen, e.g. in Settings. No animation between them: a real layout pass is what makes the native
  // surface re-bind and repaint (tv-native learned this the hard way).
  const target = full ? { x: 0, y: 0, width: vw, height: vh, opacity: 1 } : miniSlot ? { ...miniSlot, opacity: 1 } : { x: 0, y: -vh, width: vw, height: (vw * 9) / 16, opacity: 0 };
  if (layout === "off") return null;

  return (
    <View style={{ position: "absolute", left: target.x, top: target.y, width: target.width, height: target.height, opacity: target.opacity, overflow: "hidden", backgroundColor: "#000", zIndex: full ? 50 : 15 }}>
      {tv.source != null && (
        // Subtitles off unless the server's instruction picks a track (sid/sidecar), exactly as tv-native.
        <MpvPlayerView ref={tv.viewRef} source={tv.source} startTime={tv.startTime} mode={tv.mode} dynamicRange={tv.dynamicRange} supportsHdr={supportsHdr} audioMode={audioMode} subtitleSid={tv.subtitle.sid} subtitleFile={tv.subtitle.file} subtitleStyle={subtitleStyle} audioAid={tv.audioAid} options={{ sid: "no", "sub-auto": "no" }} {...tv.videoEvents} style={StyleSheet.absoluteFill} contentFit={full ? "contain" : "cover"} />
      )}
      {status.state === "bumper" && status.guide && channelId && <BumperCard channelId={channelId} guide={status.guide} remaining={status.bumperRemaining} total={status.bumperTotal} accent={accent} compact={!full} paused={status.paused} />}
      {(status.loading || status.buffering) && status.state !== "bumper" && (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} pointerEvents="none">
          <ActivityIndicator color="#fff" size={full ? "large" : "small"} />
        </View>
      )}
      {full ? <FullChrome player={tv} channel={channel} accent={accent} onBack={onGoMini} /> : <MiniChrome player={tv} onGoFull={onGoFull} onClose={onClose} />}
    </View>
  );
}

type Player = ReturnType<typeof useTvPlayer>;

function useAutoHide(ms: number) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(() => {
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), ms);
  }, [ms]);
  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return { open, show, hide };
}

const glass = { backgroundColor: "rgba(18,24,38,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" };

/** The docked player's tap overlay: play/pause, full screen and close. Swipes arrive with the Phase 3 gestures. */
function MiniChrome({ player, onGoFull, onClose }: { player: Player; onGoFull: () => void; onClose: () => void }) {
  const { open, show, hide } = useAutoHide(3500);
  const { status, controls } = player;
  return (
    <Pressable style={StyleSheet.absoluteFill} onPress={() => (open ? hide() : show())}>
      {status.error && !open && (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", padding: 16 }]} pointerEvents="none">
          <Text style={{ color: "#e6eaf1", fontSize: 13, textAlign: "center" }}>{status.error}</Text>
        </View>
      )}
      {open && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(6,10,20,0.45)", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 28 }]}>
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close the player" style={[{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }, glass]}>
            <X size={20} color="#f1f5f9" />
          </Pressable>
          <Pressable onPress={() => { controls.togglePause(); show(); }} hitSlop={8} accessibilityLabel={status.paused ? "Play" : "Pause"} style={[{ width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" }, glass]}>
            {status.paused ? <Play size={24} color="#f1f5f9" /> : <Pause size={24} color="#f1f5f9" />}
          </Pressable>
          <Pressable onPress={onGoFull} hitSlop={8} accessibilityLabel="Full screen" style={[{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }, glass]}>
            <Maximize size={20} color="#f1f5f9" />
          </Pressable>
        </View>
      )}
    </Pressable>
  );
}

/**
 * The full-screen chrome for now: back to the guide, the channel chip, title, play/pause and the live state. The
 * approved full-screen controls, the segmented scrubber and the gestures arrive in Phase 3.
 */
function FullChrome({ player, channel, accent, onBack }: { player: Player; channel?: GuideChannel; accent: string; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  const { open, show, hide } = useAutoHide(4000);
  useEffect(() => show(), [show]);
  const { status, controls } = player;
  const g = status.guide;
  const isEpisode = !!g?.showTitle && g?.season != null && g?.episode != null;
  const title = status.state === "bumper" ? "Coming up next" : isEpisode ? g?.showTitle : g?.title;
  const sub = status.state === "bumper" ? (isEpisode ? g?.showTitle : g?.title) : isEpisode ? `S${g?.season}, E${g?.episode}${g?.title ? ` · ${g.title}` : ""}` : undefined;
  const behind = status.scrubber?.behindS ?? 0;
  const atLive = status.scrubber?.atLive ?? true;
  const pad = { left: Math.max(insets.left, 20), right: Math.max(insets.right, 20) };

  return (
    <Pressable style={StyleSheet.absoluteFill} onPress={() => (open ? hide() : show())}>
      {open && (
        <>
          <View style={{ position: "absolute", top: 16, ...pad, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Pressable onPress={onBack} hitSlop={12} accessibilityLabel="Back to the guide" style={{ borderRadius: 999, backgroundColor: "rgba(18,24,38,0.6)", padding: 10 }}>
              <ArrowLeft size={22} color="#f1f5f9" />
            </Pressable>
            {channel && (
              <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, height: 40, paddingLeft: 8, paddingRight: 14, borderRadius: 999 }, glass]}>
                <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: `${accent}33` }}>
                  <Tv size={14} color={accent} />
                </View>
                <Text style={{ fontSize: 15, fontWeight: "700", color: accent }}>{channel.number}</Text>
                <Text style={{ fontSize: 15, fontWeight: "600", color: "#e6eaf1" }}>{channel.name}</Text>
              </View>
            )}
          </View>
          <View style={{ position: "absolute", bottom: 20, ...pad, flexDirection: "row", alignItems: "flex-end", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              {title && <Text numberOfLines={1} style={{ fontSize: 22, fontWeight: "800", color: "#f1f5f9" }}>{title}</Text>}
              {sub && <Text numberOfLines={1} style={{ marginTop: 2, fontSize: 14, color: "#c3c9d4" }}>{sub}</Text>}
              {status.error && <Text style={{ marginTop: 6, fontSize: 14, color: "#f87171" }}>{status.error}</Text>}
            </View>
            <Pressable onPress={() => { controls.togglePause(); show(); }} hitSlop={8} accessibilityLabel={status.paused ? "Play" : "Pause"} style={[{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" }, glass]}>
              {status.paused ? <Play size={22} color="#f1f5f9" /> : <Pause size={22} color="#f1f5f9" />}
            </Pressable>
            <Pressable onPress={() => { controls.jumpToLive(); show(); }} hitSlop={8} accessibilityLabel="Jump to live" style={[{ flexDirection: "row", alignItems: "center", gap: 6, height: 48, paddingHorizontal: 14, borderRadius: 24 }, glass]}>
              <Radio size={16} color={atLive ? "#ef4444" : "#94a3b8"} />
              <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 0.5, color: atLive ? "#ef4444" : "#94a3b8" }}>{atLive ? "LIVE" : `-${Math.floor(behind / 60)}:${String(Math.floor(behind % 60)).padStart(2, "0")}`}</Text>
            </Pressable>
          </View>
        </>
      )}
    </Pressable>
  );
}
