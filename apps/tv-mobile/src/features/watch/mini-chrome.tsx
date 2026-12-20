import { Maximize, Pause, Play, X } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";

import { glass, useAutoHide } from "./use-auto-hide";
import type { useTvPlayer } from "./use-tv-player";

type Player = ReturnType<typeof useTvPlayer>;

/**
 * The docked player's touch layer. Tap shows the overlay (close, play/pause, full screen); swipe left or right
 * changes channel; swipe up closes the player.
 */
export function MiniChrome({ player, onGoFull, onClose, onStep }: { player: Player; onGoFull: () => void; onClose: () => void; onStep: (dir: 1 | -1) => void }) {
  const { open, show, hide } = useAutoHide(3500);
  const [hint, setHint] = useState<string | null>(null);
  const [lift, setLift] = useState(0);
  const openRef = useRef(open);
  openRef.current = open;
  const { status, controls } = player;

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !openRef.current,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 12 || Math.abs(g.dy) > 12,
        onPanResponderMove: (_e, g) => {
          if (g.dy < 0 && Math.abs(g.dy) > Math.abs(g.dx)) {
            setLift(Math.max(g.dy, -120));
            setHint(g.dy < -50 ? "Release to close" : null);
          } else {
            setLift(0);
            setHint(g.dx > 40 ? "◀ Previous channel" : g.dx < -40 ? "Next channel ▶" : null);
          }
        },
        onPanResponderRelease: (_e, g) => {
          setLift(0);
          setHint(null);
          if (g.dy < -50 && Math.abs(g.dy) > Math.abs(g.dx)) onClose();
          else if (Math.abs(g.dx) > 60 && Math.abs(g.dx) > Math.abs(g.dy)) onStep(g.dx < 0 ? 1 : -1);
          else if (Math.abs(g.dx) < 8 && Math.abs(g.dy) < 8) (openRef.current ? hide : show)();
        },
        onPanResponderTerminate: () => {
          setLift(0);
          setHint(null);
        },
      }),
    [onClose, onStep, show, hide],
  );

  return (
    <View {...pan.panHandlers} style={[StyleSheet.absoluteFill, { transform: [{ translateY: lift }], opacity: lift ? Math.max(0.3, 1 + lift / 200) : 1 }]}>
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
        <View style={{ position: "absolute", top: 12, alignSelf: "center", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(0,0,0,0.6)" }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#f1f5f9" }}>{hint}</Text>
        </View>
      )}
    </View>
  );
}
