import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, PanResponder, Pressable, Text, View } from "react-native";

import { hexA } from "@/features/guide/layout";

import { createScrubController } from "./scrub-controller";
import type { ScrubberView, useTvPlayer } from "./use-tv-player";

type Player = ReturnType<typeof useTvPlayer>;

function fmt(total: number): string {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

export type ScrubberHandle = {
  /** One ±10 s step through the debounced controller (the ±10 buttons and double-taps). */
  step: (dir: 1 | -1) => void;
  /** Preview an absolute target (a drag on the video); the seek commits once, after the drag settles. */
  previewTo: (target: number) => void;
  /** The current committed (or previewed) position, the base for a drag. */
  position: () => number;
  /** Drop any pending scrub (a step or a drag) without seeking, e.g. before Go live. */
  cancel: () => void;
};

/**
 * tv-native's DVR scrubber (FeaturePanel's bar over use-tv-player's buildScrubber), sized for a phone: the segmented
 * bar with bumper segments shaded, the focused program filled in the channel accent up to the thumb, the red live
 * marker, the thumb that grows a halo while scrubbing, the slot position under it, and "LIVE" / "−m:ss" on the right
 * (tap to jump to live). Scrubbing is debounced exactly as in scrub-controller.ts: input moves a preview thumb, and
 * one seek commits 500 ms after the last input.
 */
export const Scrubber = forwardRef<ScrubberHandle, { player: Player; accent: string; onActivity: () => void }>(function Scrubber({ player, accent, onActivity }, ref) {
  const { status, controls } = player;
  const [preview, setPreview] = useState<ScrubberView | null>(null);
  const previewTarget = useRef<number | null>(null);
  const settlingRef = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hot, setHot] = useState(false);

  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrub = useMemo(
    () =>
      createScrubController({
        getPosition: () => previewTarget.current ?? controls.currentEffective(),
        getFloor: () => controls.floor(),
        getLive: () => controls.liveEdge(),
        onPreview: (t) => {
          if (t != null) {
            settlingRef.current = false;
            if (settleTimer.current) clearTimeout(settleTimer.current);
            if (commitTimer.current) clearTimeout(commitTimer.current);
            commitTimer.current = null;
          }
          previewTarget.current = t;
          setPreview(t == null ? null : controls.previewScrubber(t));
        },
        commit: (t) => {
          settlingRef.current = true;
          setHot(false);
          if (settleTimer.current) clearTimeout(settleTimer.current);
          settleTimer.current = setTimeout(() => {
            settlingRef.current = false;
            previewTarget.current = null;
            setPreview(null);
          }, 3500);
          controls.seekTo(t);
        },
      }),
    [controls],
  );
  // Keep the thumb pinned at the target until the real position lands (no snap-back on a slow reload). Compared in
  // time, not bar percent: a 10 s step is well under a percent of a long program.
  useEffect(() => {
    const target = previewTarget.current;
    if (settlingRef.current && target != null && status.scrubber && Math.abs(controls.currentEffective() - target) < 3) {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settlingRef.current = false;
      previewTarget.current = null;
      setPreview(null);
    }
  }, [status.scrubber, controls]);
  useEffect(
    () => () => {
      scrub.cancel();
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [scrub],
  );

  // A drag sets an absolute target; the controller only knows ±steps, so drive its preview/commit directly.
  const previewTo = (target: number) => {
    const t = Math.min(controls.liveEdge(), Math.max(controls.floor(), target));
    scrub.cancel();
    settlingRef.current = false;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    previewTarget.current = t;
    setHot(true);
    setPreview(controls.previewScrubber(t));
    onActivity();
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      settlingRef.current = true;
      setHot(false);
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => {
        settlingRef.current = false;
        previewTarget.current = null;
        setPreview(null);
      }, 3500);
      controls.seekTo(t);
    }, 500);
  };
  // A pending drag commit belongs to the channel it started on: drop it when the player's controls change (a new
  // channel) as well as on unmount.
  useEffect(
    () => () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = null;
    },
    [controls],
  );
  const cancelAll = () => {
    scrub.cancel();
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = null;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settlingRef.current = false;
    previewTarget.current = null;
    setHot(false);
    setPreview(null);
  };

  useImperativeHandle(ref, () => ({
    step: (dir) => {
      setHot(true);
      scrub.scrub(dir);
      onActivity();
    },
    previewTo,
    position: () => previewTarget.current ?? controls.currentEffective(),
    cancel: cancelAll,
  }));

  const sc = preview ?? status.scrubber;
  const posPct = sc?.thumbPct ?? 0;
  const livePct = sc?.livePct ?? 100;
  const atLive = sc?.atLive ?? true;
  const behind = sc?.behindS ?? 0;

  // Dragging the bar: map the touch x back to a time on the bar as it's drawn now. buildScrubber centres its mapping
  // on whichever program holds the time, so only candidates that produce this same layout (same segments) share the
  // displayed mapping; the others are ignored.
  const barW = useRef(1);
  const shownRef = useRef<ScrubberView | null>(null);
  shownRef.current = sc;
  const layoutKey = (v: ScrubberView | null | undefined) => (v ? v.segments.map((s) => `${s.leftPct.toFixed(2)}:${s.widthPct.toFixed(2)}`).join("|") : "");
  const timeAt = (x: number) => {
    const pct = Math.max(0, Math.min(100, (x / barW.current) * 100));
    const shown = layoutKey(shownRef.current);
    const lo = controls.floor();
    const hi = controls.liveEdge();
    // Programs of equal length lay out identically, so several times can match one spot: take the one nearest the
    // position on screen now, which is in the program the bar is drawn around.
    const here = previewTarget.current ?? controls.currentEffective();
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i <= 240; i++) {
      const t = lo + ((hi - lo) * i) / 240;
      const v = controls.previewScrubber(t);
      if (shown && layoutKey(v) !== shown) continue;
      const d = Math.abs(v.thumbPct - pct);
      if (d < bestD - 0.01 || (d <= bestD + 0.01 && best != null && Math.abs(t - here) < Math.abs(best - here))) {
        bestD = d;
        best = t;
      }
    }
    return best ?? controls.currentEffective();
  };
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => previewTo(timeAt(e.nativeEvent.locationX)),
        onPanResponderMove: (e) => previewTo(timeAt(e.nativeEvent.locationX)),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controls],
  );

  return (
    <View>
      <View {...pan.panHandlers} onLayout={(e: LayoutChangeEvent) => (barW.current = Math.max(1, e.nativeEvent.layout.width))} style={{ paddingVertical: 10 }}>
        <View style={{ position: "relative", height: 8, width: "100%" }} pointerEvents="none">
          {sc?.segments.map((seg, i) => (
            <View key={i} style={{ position: "absolute", top: 0, height: 8, left: `${seg.leftPct}%`, width: `${Math.max(0, seg.widthPct)}%`, paddingHorizontal: 2 }}>
              <View style={{ flex: 1, borderRadius: 999, overflow: "hidden", backgroundColor: seg.kind === "BUMPER" ? "rgba(148,163,184,0.30)" : "rgba(255,255,255,0.18)" }}>
                {seg.fillPct > 0 && <View style={{ position: "absolute", top: 0, left: 0, bottom: 0, width: `${seg.fillPct}%`, backgroundColor: accent }} />}
              </View>
            </View>
          ))}
          {(sc?.liveVisible ?? true) && <View style={{ position: "absolute", top: -4, left: `${livePct}%`, width: 2, height: 16, backgroundColor: "#ef4444" }} />}
          {hot && <View style={{ position: "absolute", top: 4, left: `${posPct}%`, width: 34, height: 34, borderRadius: 17, marginLeft: -17, marginTop: -17, backgroundColor: hexA(accent, 0.4) }} />}
          <View style={{ position: "absolute", top: 4, left: `${posPct}%`, width: hot ? 24 : 16, height: hot ? 24 : 16, borderRadius: 12, marginLeft: hot ? -12 : -8, marginTop: hot ? -12 : -8, backgroundColor: "#fff", borderWidth: hot ? 2 : 0, borderColor: accent }} />
        </View>
      </View>
      <View style={{ position: "relative", height: 22 }}>
        <Text style={{ position: "absolute", left: `${posPct}%`, transform: posPct > 80 ? [{ translateX: -64 }] : undefined, fontSize: 14, fontWeight: "600", color: hot ? "#f1f5f9" : "#c3c9d4", fontVariant: ["tabular-nums"] }}>{fmt(sc?.slotPositionS ?? 0)}</Text>
        <Pressable onPress={() => { cancelAll(); controls.jumpToLive(); onActivity(); }} hitSlop={10} style={{ position: "absolute", right: 0, flexDirection: "row", alignItems: "center", gap: 7 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: atLive ? "#ef4444" : "#64748b" }} />
          <Text style={{ fontSize: 12.5, fontWeight: "700", letterSpacing: 0.5, color: atLive ? "#ef4444" : "#94a3b8" }}>{atLive ? "LIVE" : `-${fmt(behind)}`}</Text>
        </Pressable>
      </View>
    </View>
  );
});
