import { LinearGradient } from "expo-linear-gradient";
import { ChevronDown, Info, List, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SlidersHorizontal } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hexA } from "@/features/guide/layout";
import type { GuideChannel } from "@/lib/api";
import { C } from "@/lib/theme";

import { pressRestart } from "./restart";
import { Scrubber, type ScrubberHandle } from "./scrubber";
import { glass, useAutoHide } from "./use-auto-hide";
import type { useTvPlayer } from "./use-tv-player";

type Player = ReturnType<typeof useTvPlayer>;
const CONN: Record<string, string> = { remote: "REMOTE", relay: "RELAY" };
const DOUBLE_TAP_MS = 280;

/**
 * The full-screen chrome from the approved mockup: exit, the channel chip, title and connection badge, then info,
 * the channel drawer and the Playback menu (sliders); Restart, −10 / play-pause / +10 and Go live in the centre; tv-native's
 * segmented DVR scrubber at the bottom. Gestures on the video: tap shows or hides the chrome, drag sideways scrubs
 * (debounced, clamped to live), swipe up or down changes channel, double-tap a side skips 10 s.
 */
export function FullChrome({ player, channel, accent, onBack, onStep, onOpenDrawer, onOpenPlayback, onPictureInPicture }: { player: Player; channel?: GuideChannel; accent: string; onBack: () => void; onStep: (dir: 1 | -1) => void; onOpenDrawer: () => void; onOpenPlayback: () => void; onPictureInPicture?: () => void }) {
  const insets = useSafeAreaInsets();
  const { open, show, hide } = useAutoHide(4000);
  const [info, setInfo] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const scrubRef = useRef<ScrubberHandle>(null);
  useEffect(() => show(), [show]);
  // A pending scrub belongs to the channel it started on: drop it when the channel changes.
  useEffect(() => scrubRef.current?.cancel(), [channel?.id]);
  const openRef = useRef(open);
  openRef.current = open;

  const { status, controls } = player;
  const g = status.guide;
  const isEpisode = !!g?.showTitle && g?.season != null && g?.episode != null;
  const title = status.state === "bumper" ? `Up next: ${(isEpisode ? g?.showTitle : g?.title) ?? ""}` : isEpisode ? g?.showTitle : g?.title;
  const sub = [channel?.name, status.state !== "bumper" && isEpisode ? `S${g?.season}, E${g?.episode}${g?.title ? ` · ${g.title}` : ""}` : null].filter(Boolean).join(" · ");
  const conn = status.delivery?.connection ? CONN[status.delivery.connection] : undefined;
  const atLive = status.scrubber?.atLive ?? true;
  const pad = { left: Math.max(insets.left, 24), right: Math.max(insets.right, 24) };

  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashFor = (text: string) => {
    setFlash(text);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 600);
  };

  // The video's gesture layer: tap, double-tap a side, drag sideways, swipe vertically.
  const lastTap = useRef<{ at: number; x: number } | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (tapTimer.current) clearTimeout(tapTimer.current);
    },
    [],
  );
  const width = useRef(1);
  const base = useRef(0);
  const axis = useRef<"x" | "y" | null>(null);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          axis.current = null;
          base.current = scrubRef.current?.position() ?? controls.currentEffective();
        },
        onPanResponderMove: (_e, gs) => {
          if (!axis.current && (Math.abs(gs.dx) > 14 || Math.abs(gs.dy) > 14)) axis.current = Math.abs(gs.dx) > Math.abs(gs.dy) ? "x" : "y";
          if (axis.current === "x") {
            show();
            scrubRef.current?.previewTo(base.current + gs.dx * 4);
          }
        },
        onPanResponderRelease: (e, gs) => {
          if (axis.current === "y") {
            if (Math.abs(gs.dy) > 40) onStep(gs.dy < 0 ? 1 : -1);
            return;
          }
          if (axis.current === "x") return;
          const x = e.nativeEvent.locationX;
          const now = Date.now();
          if (lastTap.current && now - lastTap.current.at < DOUBLE_TAP_MS) {
            if (tapTimer.current) clearTimeout(tapTimer.current);
            lastTap.current = null;
            const dir = x < width.current / 2 ? -1 : 1;
            if (dir === 1 && (status.scrubber?.atLive ?? true)) return;
            scrubRef.current?.step(dir);
            flashFor(dir < 0 ? "−10s" : "+10s");
            return;
          }
          lastTap.current = { at: now, x };
          // A single tap acts only once the double-tap window has passed, so a double-tap never also toggles the chrome.
          tapTimer.current = setTimeout(() => {
            tapTimer.current = null;
            lastTap.current = null;
            if (openRef.current) hide();
            else show();
          }, DOUBLE_TAP_MS);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controls, onStep, show, hide, status.scrubber?.atLive],
  );

  return (
    <View style={StyleSheet.absoluteFill} onLayout={(e) => (width.current = Math.max(1, e.nativeEvent.layout.width))}>
      <View {...pan.panHandlers} style={StyleSheet.absoluteFill} />
      {flash && (
        <View pointerEvents="none" style={{ position: "absolute", top: "45%", alignSelf: "center", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.55)" }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: "#fff" }}>{flash}</Text>
        </View>
      )}
      {status.error && (
        <View pointerEvents="none" style={{ position: "absolute", top: "40%", alignSelf: "center", maxWidth: "70%", padding: 14, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.75)" }}>
          <Text style={{ fontSize: 14, color: "#fb7185", textAlign: "center" }}>{status.error}</Text>
        </View>
      )}
      {open && (
        <>
          <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.75)", "transparent"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: 120 }} />
          <LinearGradient pointerEvents="none" colors={["transparent", "rgba(6,10,20,0.4)", "rgba(6,10,20,0.92)"]} locations={[0, 0.35, 0.75]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 160 }} />

          <View style={{ position: "absolute", top: 14, ...pad, flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Exit full screen" style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
              <ChevronDown size={24} color="#dfe4ec" />
            </Pressable>
            {channel && (
              <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: hexA(accent, 0.2), borderWidth: 1.5, borderColor: hexA(accent, 0.55) }}>
                <Text style={{ fontSize: 13, fontWeight: "800", color: "#f1f5f9" }}>{channel.number}</Text>
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "700", color: "#f1f5f9" }}>{title}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: "#c3c9d4" }}>{sub}</Text>
                {conn && (
                  <View style={{ paddingHorizontal: 5, paddingVertical: 1, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.1)" }}>
                    <Text style={{ fontSize: 9, fontWeight: "800", letterSpacing: 0.4, color: "#c3c9d4" }}>{conn}</Text>
                  </View>
                )}
              </View>
            </View>
            {onPictureInPicture && (
              <Pressable onPress={onPictureInPicture} hitSlop={8} accessibilityLabel="Picture in picture" style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
                <PictureInPicture2 size={21} color="#dfe4ec" />
              </Pressable>
            )}
            <Pressable onPress={() => setInfo(true)} hitSlop={8} accessibilityLabel="Program info" style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
              <Info size={21} color="#dfe4ec" />
            </Pressable>
            <Pressable onPress={onOpenDrawer} hitSlop={8} accessibilityLabel="Channel list" style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
              <List size={21} color="#dfe4ec" />
            </Pressable>
            <Pressable onPress={onOpenPlayback} hitSlop={8} accessibilityLabel="Playback: subtitles, audio and quality" style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
              <SlidersHorizontal size={21} color="#dfe4ec" />
            </Pressable>
          </View>

          <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 46 }}>
              <Pressable onPress={() => { pressRestart(scrubRef.current, controls); show(); }} disabled={!status.canRestart} hitSlop={8} accessibilityRole="button" accessibilityLabel="Restart program" style={{ position: "absolute", left: -110, paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.18)", opacity: status.canRestart ? 1 : 0.35 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#fff" }}>Restart</Text>
              </Pressable>
              <Pressable onPress={() => scrubRef.current?.step(-1)} hitSlop={8} accessibilityLabel="Back 10 seconds" style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.3)" }}>
                <RotateCcw size={26} color="#f1f5f9" />
                <Text style={{ position: "absolute", fontSize: 9, fontWeight: "800", color: "#f1f5f9" }}>10</Text>
              </Pressable>
              <Pressable onPress={() => { controls.togglePause(); show(); }} hitSlop={8} accessibilityLabel={status.paused ? "Play" : "Pause"} style={{ width: 68, height: 68, borderRadius: 34, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.35)" }}>
                {status.paused ? <Play size={30} color="#f1f5f9" fill="#f1f5f9" /> : <Pause size={30} color="#f1f5f9" fill="#f1f5f9" />}
              </Pressable>
              <Pressable onPress={() => scrubRef.current?.step(1)} disabled={atLive} hitSlop={8} accessibilityLabel="Forward 10 seconds" style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.3)", opacity: atLive ? 0.35 : 1 }}>
                <RotateCw size={26} color="#f1f5f9" />
                <Text style={{ position: "absolute", fontSize: 9, fontWeight: "800", color: "#f1f5f9" }}>10</Text>
              </Pressable>
              {!atLive && (
                <Pressable onPress={() => { scrubRef.current?.cancel(); controls.jumpToLive(); show(); }} hitSlop={8} style={{ position: "absolute", right: -110, paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, backgroundColor: "#ef4444" }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: "#fff" }}>Go live</Text>
                </Pressable>
              )}
            </View>
          </View>

        </>
      )}
      {/* Always mounted (only hidden with the chrome), so a scrub in flight keeps its preview and its single commit. Never
          flattened: shown, it's layout-only and Fabric folds it away; hidden (opacity, pointerEvents) it needs a real
          view, and that flip on every auto-hide corrupted Android's mount state ("Unable to find parentView" crash). */}
      <View collapsable={false} pointerEvents={open ? "auto" : "none"} style={{ position: "absolute", bottom: 14, ...pad, opacity: open ? 1 : 0 }}>
        <Scrubber ref={scrubRef} player={player} accent={accent} onActivity={show} />
      </View>
      {info && g && (
        <Modal transparent animationType="fade" supportedOrientations={["landscape", "portrait"]} onRequestClose={() => setInfo(false)}>
          <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }} onPress={() => setInfo(false)}>
            <View style={[{ width: "70%", maxHeight: "80%", borderRadius: 16, padding: 18, backgroundColor: C.card }, glass]}>
              <ScrollView>
                <Text style={{ fontSize: 20, fontWeight: "800", color: "#f1f5f9" }}>{isEpisode ? g.showTitle : g.title}</Text>
                {isEpisode && <Text style={{ marginTop: 2, fontSize: 14, color: "#c3c9d4" }}>S{g.season}, E{g.episode}{g.title ? ` · ${g.title}` : ""}</Text>}
                <Text style={{ marginTop: 8, fontSize: 13, color: "#c3c9d4" }}>{[g.year, g.contentRating, g.durationMs ? `${Math.round(g.durationMs / 60000)} min` : null].filter(Boolean).join("  ·  ")}</Text>
                {g.summary && <Text style={{ marginTop: 10, fontSize: 14, lineHeight: 21, color: "#dfe4ec" }}>{g.summary}</Text>}
                {g.genres?.length ? <Text style={{ marginTop: 10, fontSize: 12, color: "#94a3b8" }}>{g.genres.join(", ")}</Text> : null}
              </ScrollView>
            </View>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}
