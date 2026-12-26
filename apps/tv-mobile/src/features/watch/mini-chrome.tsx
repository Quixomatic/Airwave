import { Maximize, Pause, Play, X } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import { Animated, AppState, Easing, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";

import { gestureMayAct } from "./gesture-guard";
import { liftFor, shouldClose, stepFor, swipeAxis, type SwipeAxis } from "./mini-swipe";
import { glass, useAutoHide } from "./use-auto-hide";
import { useLeftAppCount } from "./use-left-app";
import type { useTvPlayer } from "./use-tv-player";

type Player = ReturnType<typeof useTvPlayer>;

/**
 * The docked player's touch layer. Tap shows the overlay (close, play/pause, full screen); swipe left or right
 * changes channel. Swipe up drags the whole docked player (`lift`, owned by the player host) with the finger: far
 * enough or fast enough and it slides off the top and the channel closes, otherwise it springs back. A drag commits to
 * one axis, so the two swipes never mix.
 */
export function MiniChrome({ player, channelId, lift, height, closeDistance, onGoFull, onClose, onStep }: { player: Player; channelId: string | null; lift: Animated.Value; height: number; closeDistance: number; onGoFull: () => void; onClose: () => void; onStep: (dir: 1 | -1) => void }) {
  const { open, show, hide } = useAutoHide(3500);
  const [hint, setHint] = useState<string | null>(null);
  const { status, controls } = player;
  const live = useRef({ open, show, hide, height, closeDistance, onClose, onStep, channelId });
  live.current = { open, show, hide, height, closeDistance, onClose, onStep, channelId };

  // A drag the app left the foreground during isn't the viewer's: it neither changes channel nor closes (gesture-guard).
  const leftApp = useLeftAppCount();
  const pan = useMemo(() => {
    let axis: SwipeAxis | null = null;
    let grantLeft = 0;
    const springBack = (velocity = 0) => Animated.spring(lift, { toValue: 0, velocity, bounciness: 4, useNativeDriver: true }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) => swipeAxis(g.dx, g.dy) != null,
      // Once the drag has picked an axis it keeps the gesture.
      onPanResponderTerminationRequest: () => axis == null,
      onPanResponderGrant: () => {
        axis = null;
        grantLeft = leftApp.current;
        lift.stopAnimation();
      },
      onPanResponderMove: (_e, g) => {
        axis ??= swipeAxis(g.dx, g.dy);
        if (axis === "y") {
          lift.setValue(liftFor(g.dy));
          setHint(shouldClose(g.dy, 0, live.current.height) ? "Release to close" : null);
        } else if (axis === "x") {
          const step = stepFor(g.dx, 0);
          setHint(step === 1 ? "Next channel ▶" : step === -1 ? "◀ Previous channel" : null);
        }
      },
      onPanResponderRelease: (_e, g) => {
        const l = live.current;
        setHint(null);
        const mayAct = gestureMayAct(grantLeft, leftApp.current, AppState.currentState === "active");
        if (axis === "y") {
          if (mayAct && shouldClose(g.dy, g.vy, l.height)) {
            // The close belongs to the channel that was swiped away: a tune that lands mid-slide isn't closed.
            const dismissed = l.channelId;
            Animated.timing(lift, { toValue: -l.closeDistance, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
              if (finished && live.current.channelId === dismissed) live.current.onClose();
            });
          } else springBack(g.vy);
          return;
        }
        // A tap or a sideways swipe can interrupt a spring still settling: put the player back either way.
        springBack();
        if (axis === "x") {
          const step = stepFor(g.dx, g.vx);
          if (step && mayAct) l.onStep(step);
        } else if (mayAct) (l.open ? l.hide : l.show)();
      },
      onPanResponderTerminate: () => {
        axis = null;
        setHint(null);
        springBack();
      },
    });
  }, [lift, leftApp]);

  return (
    <View {...pan.panHandlers} style={StyleSheet.absoluteFill}>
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
      {hint && (
        <View pointerEvents="none" style={{ position: "absolute", top: 12, alignSelf: "center", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(0,0,0,0.6)" }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#f1f5f9" }}>{hint}</Text>
        </View>
      )}
    </View>
  );
}
