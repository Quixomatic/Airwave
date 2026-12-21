// Copied from apps/tv-native/src/components/boot-splash.tsx at 0574cd21. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { markHeight, markStartOffset, SPLASH_MARK_DP, SPLASH_SCALE } from "@/components/boot-splash-scale";
import { APP_NAME } from "@/lib/app-info";
import { C } from "@/lib/theme";

/**
 * Animated boot splash, tv-native's Airwave lockup intro: the "Airwave" letters cascade up out of the mark one by
 * one, it holds briefly, then the whole splash fades out into the app. `onFinish` fires after the fade-out; the root
 * layout keeps the app mounted underneath.
 *
 * Phone differences from tv-native:
 * - The native launch screen already shows the mark, centred, at SPLASH_MARK_DP. So this splash's first frame is that
 *   same mark in the same place, and instead of tv-native's fade + scale-in, the mark glides left into its place in
 *   the lockup (same duration and curve) while the letters spill out. Once the lockup has been measured and the mark
 *   positioned, `onShown` lets the root layout hide the native splash, and the intro starts.
 * - Sizes are tv-native's scaled by SPLASH_SCALE, and letters ignore the system font size so the lockup keeps fitting.
 * - It runs on React Native's Animated with the native driver; tv-mobile doesn't ship Reanimated.
 * Curves, durations and delays are tv-native's.
 */
const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const MARK_W = SPLASH_MARK_DP;
const MARK_H = markHeight(MARK_W);
const FONT = Math.round(200 * 0.66) * SPLASH_SCALE;
const GAP = 18 * SPLASH_SCALE;
const RISE = 16 * SPLASH_SCALE;
const LETTER_START = 350; // ms: letters begin just before the mark settles, so they spill out of it
const LETTER_STEP = 55; // ms between letters
const LETTER_MS = 400;
const MARK_MS = 500;
const HOLD_MS = 450; // linger on the settled lockup
const OUT_MS = 380; // fade-out
const SHOW_BACKSTOP_MS = 1000;

function Letter({ ch, delay, started }: { ch: string; delay: number; started: boolean }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!started) return;
    const anim = Animated.timing(p, { toValue: 1, duration: LETTER_MS, delay, easing: EASE, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [p, delay, started]);
  return (
    <Animated.Text
      allowFontScaling={false}
      style={{
        fontSize: FONT,
        color: "#fff",
        fontWeight: "700",
        letterSpacing: -0.5,
        opacity: p,
        transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) }],
      }}
    >
      {ch}
    </Animated.Text>
  );
}

export function BootSplash({ onShown, onFinish }: { onShown: () => void; onFinish: () => void }) {
  const markX = useRef(new Animated.Value(0)).current;
  const rootOpacity = useRef(new Animated.Value(1)).current;
  const [started, setStarted] = useState(false);
  const gate = useRef({ laidOut: false, imageLoaded: false, shown: false });
  const letters = [...APP_NAME];

  // Hide the native splash only once the mark is drawn where it drew it: the lockup is measured and the mark
  // positioned, and the image has decoded. A short backstop starts anyway so a missed callback can't hold the app.
  const show = () => {
    if (gate.current.shown) return;
    gate.current.shown = true;
    requestAnimationFrame(() => {
      onShown();
      setStarted(true);
    });
  };
  const maybeShow = () => {
    if (gate.current.laidOut && gate.current.imageLoaded) show();
  };
  const onLockupLayout = (e: LayoutChangeEvent) => {
    if (gate.current.laidOut) return;
    gate.current.laidOut = true;
    markX.setValue(markStartOffset(e.nativeEvent.layout.width, MARK_W));
    maybeShow();
  };
  const onMarkLoaded = () => {
    gate.current.imageLoaded = true;
    maybeShow();
  };
  useEffect(() => {
    const backstop = setTimeout(show, SHOW_BACKSTOP_MS);
    return () => clearTimeout(backstop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!started) return;
    Animated.timing(markX, { toValue: 0, duration: MARK_MS, easing: EASE, useNativeDriver: true }).start();
    const introEnd = LETTER_START + letters.length * LETTER_STEP + LETTER_MS;
    const fadeAt = introEnd + HOLD_MS;
    const fadeTimer = setTimeout(() => {
      Animated.timing(rootOpacity, { toValue: 0, duration: OUT_MS, easing: EASE, useNativeDriver: true }).start();
    }, fadeAt);
    // Hand off on a plain JS timer rather than an animation completion callback, so the splash always clears.
    const doneTimer = setTimeout(onFinish, fadeAt + OUT_MS + 40);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: C.bg, alignItems: "center", justifyContent: "center", opacity: rootOpacity }]}
    >
      <View onLayout={onLockupLayout} style={{ flexDirection: "row", alignItems: "center", gap: GAP }}>
        <Animated.View style={{ transform: [{ translateX: markX }] }}>
          <Image source={require("../../assets/logo.png")} resizeMode="contain" onLoadEnd={onMarkLoaded} style={{ width: MARK_W, height: MARK_H }} />
        </Animated.View>
        <View style={{ flexDirection: "row" }}>
          {letters.map((ch, i) => (
            <Letter key={i} ch={ch} delay={LETTER_START + i * LETTER_STEP} started={started} />
          ))}
        </View>
      </View>
    </Animated.View>
  );
}
