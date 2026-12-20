import { MpvPlayerView, mpvDisplay } from "@airwave/mpv-player";
import * as ScreenOrientation from "expo-screen-orientation";
import { setStatusBarHidden } from "expo-status-bar";
import { ArrowLeft, Pause, Play, Radio, Tv } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGuide } from "@/hooks/queries";
import type { GuideChannel } from "@/lib/api";
import { useAudioMode } from "@/lib/audio-pref";
import { useMpvSubtitleStyle } from "@/lib/subtitle-style";

import { accentForChannel } from "./accent";
import { BumperCard } from "./bumper-card";
import { Ctx, type Layout, type PlayerCtx } from "./player-ctx";
import { useTvPlayer } from "./use-tv-player";

export { usePlayer } from "./player-ctx";

/**
 * The persistent player, as in tv-native: playback lives at the root, one PlayerHost and one mpv view for the whole
 * app, and channel changes flow through channelId instead of remounting it. Phase 1 has two layouts: off, and
 * full-screen in landscape. The docked mini player above the guide arrives with the portrait guide.
 */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [activeChannelId, setActive] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("off");

  const tune = useCallback((channelId: string) => {
    setActive(channelId);
    setLayout("full");
  }, []);
  const goFull = useCallback(() => setLayout("full"), []);
  const stop = useCallback(() => {
    setActive(null);
    setLayout("off");
  }, []);
  // No mini layout yet: going "mini" stops playback until the docked player exists.
  const goMini = stop;
  const noop = useCallback(() => {}, []);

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

  // Android's Back leaves the full-screen player the same way the on-screen arrow does: the player is an overlay, not a
  // route, so without this Back would act on the screen underneath (or exit the app).
  useEffect(() => {
    if (layout !== "full") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      stop();
      return true;
    });
    return () => sub.remove();
  }, [layout, stop]);

  // Full screen is landscape; everything else is portrait for now (the rotation behaviour comes with the guide).
  useEffect(() => {
    void ScreenOrientation.lockAsync(layout === "full" ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    setStatusBarHidden(layout === "full", "fade");
  }, [layout]);

  const value = useMemo<PlayerCtx>(
    () => ({ activeChannelId, playingChannelId: activeChannelId, layout, miniFocused: false, miniSel: 0, tune, goFull, goMini, stop, focusMini: noop, blurMini: noop, miniMove: noop, miniActivate: noop, channelStep, setMiniSlot: noop }),
    [activeChannelId, layout, tune, goFull, goMini, stop, noop, channelStep],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <PlayerHost channelId={activeChannelId} layout={layout} channel={lineup.find((c) => c.id === activeChannelId)} onBack={stop} />
    </Ctx.Provider>
  );
}

function PlayerHost({ channelId, layout, channel, onBack }: { channelId: string | null; layout: Layout; channel?: GuideChannel; onBack: () => void }) {
  const accent = accentForChannel(channel);
  const audioMode = useAudioMode();
  const subtitleStyle = useMpvSubtitleStyle();
  const supportsHdr = useMemo(() => mpvDisplay.getInfo()?.hdr ?? false, []);
  const full = layout === "full";
  const tv = useTvPlayer(channelId, { quality: "original", audioMode }, full);
  const { status } = tv;

  if (layout === "off") return null;

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "#000", zIndex: 50 }]}>
      {tv.source != null && (
        // Subtitles off unless the server's instruction picks a track (sid/sidecar), exactly as tv-native.
        <MpvPlayerView ref={tv.viewRef} source={tv.source} startTime={tv.startTime} mode={tv.mode} dynamicRange={tv.dynamicRange} supportsHdr={supportsHdr} audioMode={audioMode} subtitleSid={tv.subtitle.sid} subtitleFile={tv.subtitle.file} subtitleStyle={subtitleStyle} audioAid={tv.audioAid} options={{ sid: "no", "sub-auto": "no" }} {...tv.videoEvents} style={StyleSheet.absoluteFill} contentFit="contain" />
      )}
      {status.state === "bumper" && status.guide && channelId && <BumperCard channelId={channelId} guide={status.guide} remaining={status.bumperRemaining} total={status.bumperTotal} accent={accent} paused={status.paused} />}
      {(status.loading || status.buffering) && status.state !== "bumper" && (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} pointerEvents="none">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}
      <FullChrome player={tv} channel={channel} accent={accent} onBack={onBack} />
    </View>
  );
}

type Player = ReturnType<typeof useTvPlayer>;

/**
 * Phase 1 full-screen chrome: tap to show, back, the channel chip and play/pause with the live state. The full
 * control set (the segmented DVR scrubber, ±10, the playback menu, the channel drawer and the gestures) comes in
 * Phase 3, matching the approved mockup.
 */
function FullChrome({ player, channel, accent, onBack }: { player: Player; channel?: GuideChannel; accent: string; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poke = useCallback(() => {
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 4000);
  }, []);
  useEffect(() => {
    poke();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poke]);

  const { status, controls } = player;
  const g = status.guide;
  const isEpisode = !!g?.showTitle && g?.season != null && g?.episode != null;
  const title = status.state === "bumper" ? "Coming up next" : isEpisode ? g?.showTitle : g?.title;
  const sub = status.state === "bumper" ? (isEpisode ? g?.showTitle : g?.title) : isEpisode ? `S${g?.season}, E${g?.episode}${g?.title ? ` · ${g.title}` : ""}` : undefined;
  const behind = status.scrubber?.behindS ?? 0;
  const atLive = status.scrubber?.atLive ?? true;
  const pad = { left: Math.max(insets.left, 20), right: Math.max(insets.right, 20) };

  return (
    <Pressable style={StyleSheet.absoluteFill} onPress={() => (open ? setOpen(false) : poke())}>
      {open && (
        <>
          <View style={{ position: "absolute", top: 16, ...pad, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Pressable onPress={onBack} hitSlop={12} style={{ borderRadius: 999, backgroundColor: "rgba(18,24,38,0.6)", padding: 10 }}>
              <ArrowLeft size={22} color="#f1f5f9" />
            </Pressable>
            {channel && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 40, paddingLeft: 8, paddingRight: 14, borderRadius: 999, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(18,24,38,0.55)" }}>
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
            <Pressable onPress={() => { controls.togglePause(); poke(); }} hitSlop={8} style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(18,24,38,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" }}>
              {status.paused ? <Play size={22} color="#f1f5f9" /> : <Pause size={22} color="#f1f5f9" />}
            </Pressable>
            <Pressable onPress={() => { controls.jumpToLive(); poke(); }} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 48, paddingHorizontal: 14, borderRadius: 24, backgroundColor: "rgba(18,24,38,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" }}>
              <Radio size={16} color={atLive ? "#ef4444" : "#94a3b8"} />
              <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 0.5, color: atLive ? "#ef4444" : "#94a3b8" }}>{atLive ? "LIVE" : `-${Math.floor(behind / 60)}:${String(Math.floor(behind % 60)).padStart(2, "0")}`}</Text>
            </Pressable>
          </View>
        </>
      )}
    </Pressable>
  );
}
