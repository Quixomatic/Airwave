import { addHardwareKeyListener } from "@airwave/key-input";
import { useEffect, useRef } from "react";
import * as RN from "react-native";

import { getRemotePrefs, SENSITIVITY_SCALE, subscribeRemotePrefs } from "@/lib/remote-prefs";

import { tvEventToKey, type KeyEvent, type SemanticKey } from "./keys";
import { recordTraceEvent, type RawTVEvent } from "./remote-trace";
import { createSwipeStepper, DEFAULT_STEPPER_CONFIG, type PanPhase, type SwipePolicy, type SwipeTarget } from "./touchpad";

/**
 * The input dispatcher — the RN-TV port of tv-web's `lib/input/dispatcher.ts`. Same model: a single
 * event source feeds a priority-ordered stack of layers, each declaring which keys it consumes;
 * a layer that isn't on top is never consulted. On tv-web the source is a window keydown listener;
 * here it's the TV remote via `useTVEventHandler`. Touch call sites drive the SAME state the layers
 * mutate, so the two input methods share one zone machine (exactly like the tv-web model).
 */
export const LAYER = { BASE: 0, CHROME: 100, OVERLAY: 200, MODAL: 300 } as const;

export type KeyHandler = (e: KeyEvent) => boolean | void;

/** A layer's touchpad swipe policy: a policy, `false` for no swipes, or undefined when the layer doesn't take part (it is skipped). */
type SwipeOpt = SwipePolicy | false | undefined;

type Layer = { id: string; priority: number; seq: number; onKey?: KeyHandler; swipe: () => SwipeOpt };

const layers: Layer[] = [];
let seqCounter = 0;

function sortLayers() {
  layers.sort((a, b) => b.priority - a.priority || b.seq - a.seq);
}

// Input-activity observers (e.g. the mini-player idle→fullscreen timer): fired on any dispatched key.
// Touch call sites (a root onTouchStart) notify via `notifyInputActivity` since touch bypasses the keys.
let activityListeners: Array<() => void> = [];
/** Notify all activity observers that the user did something (a key OR a touch). */
export function notifyInputActivity(): void {
  for (const l of [...activityListeners]) l();
}
/** Subscribe to any input activity; returns an unsubscribe. */
export function onInputActivity(cb: () => void): () => void {
  activityListeners.push(cb);
  return () => {
    activityListeners = activityListeners.filter((l) => l !== cb);
  };
}

/** Run a key through the stack top→bottom until a layer claims it (returns true). `digit` carries 0–9
 *  for a `digit` key (from the hardware-keyboard source / a future number-remote). `swipe` marks a step from the touchpad. */
export function dispatchKey(key: SemanticKey, digit?: number, swipe?: { fresh: boolean }): boolean {
  if (key === "unknown") return false;
  notifyInputActivity();
  const e: KeyEvent = swipe ? { key, digit, source: "swipe", fresh: swipe.fresh } : { key, digit };
  for (const layer of [...layers]) {
    if (layer.onKey?.(e) === true) return true;
  }
  return false;
}

/**
 * Register a key layer for as long as this component is mounted and `active`. `swipe` opts the layer into touchpad swipes: the
 * top-most layer that declares one paces the swipe steps (`false` turns swipes off while it is on top). It is read when a swipe
 * starts, so it can follow the layer's current zone.
 */
export function useKeyLayer(opts: { id: string; priority: number; active?: boolean; onKey?: KeyHandler; swipe?: SwipePolicy | false }) {
  const { id, priority, active = true } = opts;
  const ref = useRef(opts.onKey);
  ref.current = opts.onKey;
  const swipeRef = useRef<SwipeOpt>(opts.swipe);
  swipeRef.current = opts.swipe;
  useEffect(() => {
    if (!active) return;
    const layer: Layer = { id, priority, seq: seqCounter++, onKey: (e) => ref.current?.(e), swipe: () => swipeRef.current };
    layers.push(layer);
    sortLayers();
    syncPanGesture();
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      syncPanGesture();
    };
  }, [id, priority, active]);
}

/** The zone that paces swipes right now: the top-most layer declaring a swipe policy. */
export function swipeTarget(): SwipeTarget {
  for (const layer of layers) {
    const s = layer.swipe();
    // The policy object stands for the area inside the layer (the guide's grid vs its sidebar, the panel's scrubber vs its buttons).
    if (s !== undefined) return { id: layer, area: s, policy: s || null };
  }
  return { id: null, policy: null };
}

// The tvOS pan recognizer (react-native-tvos `enableTVPanGesture`). On while touchpad swipes are on and the zone in charge takes
// them, or while a tool holds it (the remote input trace); off otherwise, so screens that don't use swipes keep the stock remote.
const TV_PAN_CTL = (RN as unknown as {
  TVEventControl?: { enableTVPanGesture?: () => void; disableTVPanGesture?: () => void };
}).TVEventControl;
let panHolds = 0;
let panOn = false;
function syncPanGesture(): void {
  const want = panHolds > 0 || (getRemotePrefs().swipes && swipeTarget().policy !== null);
  if (want === panOn || !TV_PAN_CTL) return;
  panOn = want;
  if (want) TV_PAN_CTL.enableTVPanGesture?.();
  else TV_PAN_CTL.disableTVPanGesture?.();
}
/** Keep the pan recognizer on (for a measuring tool) until the returned release is called. */
export function holdPanGesture(): () => void {
  panHolds += 1;
  syncPanGesture();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    panHolds -= 1;
    syncPanGesture();
  };
}

const stepperConfig = { ...DEFAULT_STEPPER_CONFIG };
/** The touchpad source: pan samples in, paced directional steps out through `dispatchKey`. */
const stepper = createSwipeStepper({
  config: stepperConfig,
  target: () => {
    const t = swipeTarget();
    if (!t.policy || getRemotePrefs().momentum) return t;
    const off = { momentum: 0 };
    return { ...t, policy: { ...t.policy, ...off, horizontal: t.policy.horizontal && { ...t.policy.horizontal, ...off } } };
  },
  emit: (dir, fresh) => void dispatchKey(dir, undefined, { fresh }),
  now: () => performance.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});
function applyRemotePrefs() {
  const p = getRemotePrefs();
  stepperConfig.distanceScale = SENSITIVITY_SCALE[p.sensitivity];
  if (!p.swipes) stepper.reset();
  syncPanGesture();
}
applyRemotePrefs();
subscribeRemotePrefs(applyRemotePrefs);

const PAN_PHASE: Record<string, PanPhase> = { Began: "begin", Changed: "move", Ended: "end" };

/** Feed one raw pan event to the stepper (when swipes are on). */
function onPan(e: RawTVEvent): void {
  const b = e.body;
  const phase = b?.state ? PAN_PHASE[b.state] : undefined;
  if (!b || !phase || !getRemotePrefs().swipes) return;
  stepper.pan({ phase, x: b.x ?? 0, y: b.y ?? 0, vx: b.velocityX ?? 0, vy: b.velocityY ?? 0 });
}

/**
 * The TV D-pad event source — call once at the app root. `useTVEventHandler` exists ONLY in the
 * react-native-tvos build (the tvOS / Android TV targets); on the standard RN build (iPad) it's
 * undefined, so this is a no-op there and touch drives the state instead. The `if` is constant per
 * build (never toggles at runtime), so the conditional hook call is safe.
 */
export function useTVInput() {
  const RNTV = RN as unknown as {
    useTVEventHandler?: (cb: (e: RawTVEvent) => void) => void;
    TVEventControl?: { enableTVMenuKey?: () => void; disableTVMenuKey?: () => void };
  };
  const useTVEventHandler = RNTV.useTVEventHandler;
  // Enable the tvOS Menu button so it delivers a `menu` event to our dispatcher (→ `back`) for in-app
  // back navigation (close Info, close panels, dock/undock the player) instead of the OS immediately
  // backgrounding the app to Home. No-op on the iPad build. At the true guide root the guide flips this
  // back OFF via `setBackExitsApp(true)` so Back exits to Home per Apple's HIG (see below).
  useEffect(() => {
    const ctl = RNTV.TVEventControl;
    ctl?.enableTVMenuKey?.();
    return () => ctl?.disableTVMenuKey?.();
  }, [RNTV.TVEventControl]);
  if (useTVEventHandler) {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useTVEventHandler((e) => {
      // Pure translation only. Press-and-hold on ◄/► arrives as `longLeft`/`longRight` (react-native-tvos
      // does NOT stream repeats; same mechanism as `longSelect`), with `eventKeyAction` 0 = press-start,
      // 1 = release. We translate those to `leftHold`/`rightHold` (start) and `holdEnd` (release) semantic
      // keys and feed them into the zone stack like any other key — the *behavior* (a repeat interval while
      // held) is owned by whichever layer is on top (the feature-panel CHROME zone), NOT here. That keeps
      // this global source dumb and can never affect a zone that doesn't opt in (e.g. the guide).
      recordTraceEvent(e, performance.now());
      const et = e.eventType;
      // Touchpad pans go to the swipe stepper, which dispatches paced steps of its own. Nothing else changes path.
      if (et === "pan") {
        onPan(e);
        return;
      }
      if (et === "longLeft" || et === "longRight") {
        const release = e.eventKeyAction === 1;
        stepper.suspend(!release);
        dispatchKey(release ? "holdEnd" : et === "longLeft" ? "leftHold" : "rightHold");
        return;
      }
      const key = tvEventToKey(et);
      // A real button press ends any swipe in progress. An edge click right after a swipe step the same way is one intent: swallow it.
      if (key !== "unknown" && stepper.press(key)) return;
      dispatchKey(key);
    });
  }
}

// tvOS Menu-key control, cached at module load. Lets the guide flip the Menu/Back button between
// "in-app back" (enabled — the default) and "exit to the Home screen" (disabled) as the app enters or
// leaves its true root — the tvOS analogue of tv-web's `platformBack()`. On tvOS, the OS only exits the
// app when the Menu key is NOT captured, so a one-press root exit requires disabling it *before* the
// press, i.e. reactively as the app reaches root. No-op off tvOS (TVEventControl is undefined on
// iPad/Android — there Back is a hardware key handled by `useAndroidBack`, and iPad has no Back at all).
const TV_MENU_CTL = (RN as unknown as {
  TVEventControl?: { enableTVMenuKey?: () => void; disableTVMenuKey?: () => void };
}).TVEventControl;

/** At the true root (nothing in-app left to go back to), disable the Menu key so tvOS backgrounds the
 *  app to Home on Back; otherwise keep it enabled so Back navigates in-app. Call reactively from the
 *  screen that owns the root (the guide). No-op off tvOS. */
export function setBackExitsApp(atRoot: boolean): void {
  if (!TV_MENU_CTL) return;
  if (atRoot) TV_MENU_CTL.disableTVMenuKey?.();
  else TV_MENU_CTL.enableTVMenuKey?.();
}

/**
 * The HARDWARE-KEYBOARD event source (`@airwave/key-input`) — call once at the app root alongside
 * `useTVInput`. On iPad/tvOS it reads GCKeyboard (a Magic Keyboard, any BT keyboard, a keyboard-equipped
 * remote) and feeds the SAME dispatcher, so the D-pad zone machine + channel-number entry are finally
 * drivable on a device with no TV remote. The native layer already maps to our vocabulary
 * (up/down/left/right/ok/back/chUp/chDown/digit); here we just forward it. No-op if the native module
 * isn't in the build yet (older binary). Android/Fire TV get the same contract via `onKeyDown` later.
 */
export function useHardwareKeyInput() {
  useEffect(() => {
    const sub = addHardwareKeyListener((e) => {
      dispatchKey(e.key as SemanticKey, e.digit >= 0 ? e.digit : undefined);
    });
    return () => sub.remove();
  }, []);
}

/**
 * The Android hardware-BACK source — call once at the app root. On Android the remote's Back button is
 * NOT reliably delivered via `dispatchKeyEvent` (modern Android routes it through the predictive-back
 * dispatcher), so unlike the D-pad it's caught here via RN's `BackHandler`. Because `dispatchKey`
 * returns synchronously whether a layer claimed the key, we can honor Android's contract exactly:
 * return `true` to consume Back as in-app navigation (close Info / panel / go back a screen), or `false`
 * when nothing claims it (the guide root) so RN performs the default action and the app exits to the
 * launcher — the real "regular Back button" behavior. Android-only: iOS has no hardware Back, and tvOS
 * delivers Menu→`back` through `useTVEventHandler` already (registering here would double-fire it).
 */
export function useAndroidBack() {
  useEffect(() => {
    if (RN.Platform.OS !== "android") return;
    const sub = RN.BackHandler.addEventListener("hardwareBackPress", () => dispatchKey("back"));
    return () => sub.remove();
  }, []);
}
