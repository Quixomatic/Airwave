import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * What a playing channel does when the person leaves the app, per device:
 *  - `pictureInPicture`: keep watching in the system picture in picture window (on by default).
 *  - `backgroundAudio`: keep listening with the app in the background and the screen locked (on by default).
 * With both off, playback pauses when the app goes to the background.
 */
export type BackgroundPrefs = { pictureInPicture: boolean; backgroundAudio: boolean };

const KEY = "airwave-background-prefs";
const DEFAULTS: BackgroundPrefs = { pictureInPicture: true, backgroundAudio: true };

let prefs: BackgroundPrefs = DEFAULTS;
const listeners = new Set<() => void>();

/** Seed from AsyncStorage at launch; a failed or malformed read keeps the defaults. */
export async function hydrateBackgroundPrefs(): Promise<void> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return;
  try {
    const v = JSON.parse(raw) as Partial<BackgroundPrefs>;
    prefs = {
      pictureInPicture: typeof v.pictureInPicture === "boolean" ? v.pictureInPicture : DEFAULTS.pictureInPicture,
      backgroundAudio: typeof v.backgroundAudio === "boolean" ? v.backgroundAudio : DEFAULTS.backgroundAudio,
    };
  } catch {
    /* keep the defaults */
  }
}

export function getBackgroundPrefs(): BackgroundPrefs {
  return prefs;
}

export function setBackgroundPrefs(next: Partial<BackgroundPrefs>): void {
  prefs = { ...prefs, ...next };
  void AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => {});
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useBackgroundPrefs(): BackgroundPrefs {
  return useSyncExternalStore(subscribe, getBackgroundPrefs);
}
