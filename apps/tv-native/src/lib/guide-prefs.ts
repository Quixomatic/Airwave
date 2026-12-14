import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * How the channel guide looks and draws on this device. A per-device preference, stored as one JSON value in
 * AsyncStorage and hydrated once at launch into a module variable so `getGuidePrefs()` is synchronous (the same pattern as
 * `audio-pref.ts`). A small external store notifies the guide and the settings page when it changes.
 *
 *  - `rows`: "native" (the default) draws the guide's rows in one native view, on Android TV and only when the app build
 *    has the native module; the guide falls back to classic by itself when anything goes wrong (see
 *    `features/guide/guide-renderer.ts`). "classic" draws them as React Native views, which is what every other platform
 *    always does whatever the pref says. Settings -> Guide -> Guide rendering shows them as Native and Classic.
 */
export type GuideRows = "classic" | "native";

export type GuidePrefs = {
  rows: GuideRows;
};

export const DEFAULT_GUIDE_PREFS: GuidePrefs = { rows: "native" };

const KEY = "cg-guide-prefs";
/** Present while the native rows are in their first seconds on screen. Found at launch, it means the app died while they were drawing. */
const IN_FLIGHT_KEY = "cg-guide-native-inflight";

/** One validator per field: a stored value it doesn't accept falls back to the field's default. */
const VALID: { [K in keyof GuidePrefs]: (v: unknown) => v is GuidePrefs[K] } = {
  rows: (v): v is GuideRows => v === "classic" || v === "native",
};
const FIELDS = Object.keys(VALID) as (keyof GuidePrefs)[];

/** The prefs a stored string describes. Anything missing, unknown, or not JSON at all is replaced by its default. */
export function parseGuidePrefs(raw: string | null | undefined): GuidePrefs {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: use the defaults.
  }
  const out: Record<string, unknown> = { ...DEFAULT_GUIDE_PREFS };
  for (const k of FIELDS) if (VALID[k](stored[k])) out[k] = stored[k];
  return out as GuidePrefs;
}

let _prefs: GuidePrefs = DEFAULT_GUIDE_PREFS;
const listeners = new Set<() => void>();

/** Seed the in-memory prefs from AsyncStorage. Awaited at launch (alongside loadSession/loadDevice). Never throws: a
 *  storage failure leaves the defaults. */
export async function hydrateGuidePrefs(): Promise<void> {
  try {
    _prefs = parseGuidePrefs(await AsyncStorage.getItem(KEY));
  } catch {
    _prefs = DEFAULT_GUIDE_PREFS;
  }
  try {
    _nativeCrashed = (await AsyncStorage.getItem(IN_FLIGHT_KEY)) != null;
  } catch {
    // Unreadable is not the same as clear: a crash may be recorded there, so keep the classic rows until Native is picked again.
    _nativeCrashed = true;
  }
  // The guide may already be on screen (launch opens navigation once every startup task has settled, even a failed one).
  for (const l of listeners) l();
}

export function getGuidePrefs(): GuidePrefs {
  return _prefs;
}

/** Change some prefs: persists them and notifies subscribers. A value the field doesn't accept is ignored. */
export function setGuidePrefs(patch: Partial<GuidePrefs>): void {
  const merged: Record<string, unknown> = { ..._prefs };
  for (const k of FIELDS) if (patch[k] !== undefined && VALID[k](patch[k])) merged[k] = patch[k];
  const next = merged as GuidePrefs;
  if (FIELDS.every((k) => next[k] === _prefs[k])) return;
  _prefs = next;
  void AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  for (const l of listeners) l();
}

/** Calls `cb` after every change to the prefs. Returns the unsubscribe function. */
export function subscribeGuidePrefs(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** Reactive read for React components. The snapshot only changes identity when a pref does. */
export function useGuidePrefs(): GuidePrefs {
  return useSyncExternalStore(subscribeGuidePrefs, getGuidePrefs);
}

// The crash sentinel. A thrown drawing error falls back to Classic by itself (see features/guide/guide-renderer.ts), but a hard native
// crash takes the whole app down, and the guide is the home screen: without this, the next launch would draw Native again and crash again.
// The native rows write IN_FLIGHT_KEY before they first draw and remove it once they have drawn without trouble for a while (or unmount).
// Found at launch, the guide keeps the classic rows on every launch until the user picks Native again in Settings.
// Set until the marker has been read (`hydrateGuidePrefs`): before that a crash can't be ruled out, so the guide keeps the classic rows.
let _nativeCrashed = true;
let _armed = 0;

/** The app died while the native rows were drawing, on an earlier launch, and Native has not been picked again since. */
export function nativeGuideCrashed(): boolean {
  return _nativeCrashed;
}

/** Reactive read of `nativeGuideCrashed`. */
export function useNativeGuideCrashed(): boolean {
  return useSyncExternalStore(subscribeGuidePrefs, nativeGuideCrashed);
}

/**
 * The native rows are about to draw: writes the in-flight flag and resolves once it is stored, so a crash on the first frame is still
 * caught. Returns `release`, which removes the flag once no native rows are still in their first seconds (call it once each: after the
 * healthy period, or on unmount, whichever comes first). `ready` is false when the flag could not be stored: the native rows must not draw then,
 * since a crash would go unrecorded.
 */
export function armNativeGuide(): { ready: Promise<boolean>; release: () => void } {
  _armed += 1;
  let released = false;
  const ready = AsyncStorage.setItem(IN_FLIGHT_KEY, "1").then(
    () => true,
    () => false,
  );
  const release = () => {
    if (released) return;
    released = true;
    _armed -= 1;
    if (_armed > 0) return;
    // After the write, so a slow write can't put the flag back once it is removed.
    void ready.then(() => (_armed > 0 ? undefined : AsyncStorage.removeItem(IN_FLIGHT_KEY))).catch(() => {});
  };
  return { ready, release };
}

/** The user picked Native again: forget the crash, so the guide tries the native rows. */
export function clearNativeGuideCrash(): void {
  if (!_nativeCrashed) return;
  _nativeCrashed = false;
  void AsyncStorage.removeItem(IN_FLIGHT_KEY).catch(() => {});
  for (const l of listeners) l();
}

/** For tests: back to the launch state (marker not read yet, nothing armed) without touching storage. */
export function resetNativeGuideCrash(): void {
  _nativeCrashed = true;
  _armed = 0;
}
