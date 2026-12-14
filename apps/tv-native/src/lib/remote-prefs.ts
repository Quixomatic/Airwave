import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * How the Apple TV remote's touch surface behaves on this device. A per-device preference, stored as one JSON value in AsyncStorage
 * and hydrated once at launch into a module variable so reads are synchronous (the same pattern as `guide-prefs.ts`).
 *
 *  - `swipes`: whether swiping on the touch surface navigates. On by default; clicking the clickpad edges always works too.
 *  - `sensitivity`: how far a swipe travels per step. "high" steps sooner, "low" needs more travel.
 *  - `momentum`: whether a fast swipe keeps going for a few steps after the thumb lifts (in long lists only).
 */
export type SwipeSensitivity = "low" | "medium" | "high";

export type RemotePrefs = {
  swipes: boolean;
  sensitivity: SwipeSensitivity;
  momentum: boolean;
};

export const DEFAULT_REMOTE_PREFS: RemotePrefs = { swipes: true, sensitivity: "medium", momentum: true };

const KEY = "cg-remote-prefs";

const VALID: { [K in keyof RemotePrefs]: (v: unknown) => v is RemotePrefs[K] } = {
  swipes: (v): v is boolean => typeof v === "boolean",
  sensitivity: (v): v is SwipeSensitivity => v === "low" || v === "medium" || v === "high",
  momentum: (v): v is boolean => typeof v === "boolean",
};
const FIELDS = Object.keys(VALID) as (keyof RemotePrefs)[];

/** The distance multiplier a sensitivity stands for (applied to the step distance and the dead zone). */
export const SENSITIVITY_SCALE: Record<SwipeSensitivity, number> = { low: 1.35, medium: 1, high: 0.75 };

/** The prefs a stored string describes. Anything missing, unknown, or not JSON at all is replaced by its default. */
export function parseRemotePrefs(raw: string | null | undefined): RemotePrefs {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: use the defaults.
  }
  const out: Record<string, unknown> = { ...DEFAULT_REMOTE_PREFS };
  for (const k of FIELDS) if (VALID[k](stored[k])) out[k] = stored[k];
  return out as RemotePrefs;
}

let _prefs: RemotePrefs = DEFAULT_REMOTE_PREFS;
const listeners = new Set<() => void>();

/** Seed the in-memory prefs from AsyncStorage. Awaited at launch. Never throws: a storage failure leaves the defaults. */
export async function hydrateRemotePrefs(): Promise<void> {
  try {
    _prefs = parseRemotePrefs(await AsyncStorage.getItem(KEY));
  } catch {
    _prefs = DEFAULT_REMOTE_PREFS;
  }
  for (const l of [...listeners]) l();
}

export function getRemotePrefs(): RemotePrefs {
  return _prefs;
}

/** Change some prefs: persists them and notifies subscribers. A value the field doesn't accept is ignored. */
export function setRemotePrefs(patch: Partial<RemotePrefs>): void {
  const merged: Record<string, unknown> = { ..._prefs };
  for (const k of FIELDS) if (patch[k] !== undefined && VALID[k](patch[k])) merged[k] = patch[k];
  const next = merged as RemotePrefs;
  if (FIELDS.every((k) => next[k] === _prefs[k])) return;
  _prefs = next;
  void AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  for (const l of [...listeners]) l();
}

/** Calls `cb` after every change to the prefs. Returns the unsubscribe function. */
export function subscribeRemotePrefs(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** Reactive read for React components. */
export function useRemotePrefs(): RemotePrefs {
  return useSyncExternalStore(subscribeRemotePrefs, getRemotePrefs);
}
