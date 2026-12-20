// Copied from apps/tv-native/src/lib/subtitle-pref.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * "Keep my subtitle choice between programs" (default on). When on, the player echoes the language and label of the
 * subtitle the server last said was on, and the server shows the best track in that language on the next program
 * (whose stream ids all differ). Off: a choice applies to the program it was made on. A per-device pref, hydrated
 * once at launch into a module var so reads are synchronous (the same pattern as `audio-pref.ts`).
 */
const KEY = "cg-subtitle-carry";

let _carry = true;
const listeners = new Set<() => void>();

/** Seed the in-memory pref from AsyncStorage. Awaited at launch. Never throws: a storage failure keeps the default. */
export async function hydrateSubtitleCarry(): Promise<void> {
  try {
    _carry = (await AsyncStorage.getItem(KEY)) !== "off";
  } catch {
    _carry = true;
  }
  for (const l of [...listeners]) l();
}

export function getSubtitleCarry(): boolean {
  return _carry;
}

export function setSubtitleCarry(on: boolean): void {
  if (on === _carry) return;
  _carry = on;
  void AsyncStorage.setItem(KEY, on ? "on" : "off").catch(() => {});
  for (const l of [...listeners]) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSubtitleCarry(): boolean {
  return useSyncExternalStore(subscribe, getSubtitleCarry);
}
