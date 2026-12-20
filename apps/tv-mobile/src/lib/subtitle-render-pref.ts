// Copied from apps/tv-native/src/lib/subtitle-render-pref.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * How this device shows subtitles. "auto" lets the server hand a subtitle to the player (mpv) to draw itself
 * whenever the program plays directly, with no transcode; "burn" always asks Plex to burn it into the video, the
 * pre-contract behavior, kept as an escape hatch. A per-device pref, hydrated once at launch into a module var so
 * reads are synchronous (the same pattern as `audio-pref.ts`). It applies from the next subtitle pick or program.
 */
export type SubtitleRender = "auto" | "burn";

const KEY = "cg-subtitle-render";

let _render: SubtitleRender = "auto";
const listeners = new Set<() => void>();

/** Seed the in-memory pref from AsyncStorage. Awaited at launch. Never throws: a storage failure keeps the default. */
export async function hydrateSubtitleRender(): Promise<void> {
  try {
    _render = (await AsyncStorage.getItem(KEY)) === "burn" ? "burn" : "auto";
  } catch {
    _render = "auto";
  }
  for (const l of [...listeners]) l();
}

export function getSubtitleRender(): SubtitleRender {
  return _render;
}

export function setSubtitleRender(render: SubtitleRender): void {
  if (render === _render) return;
  _render = render;
  void AsyncStorage.setItem(KEY, render).catch(() => {});
  for (const l of [...listeners]) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSubtitleRender(): SubtitleRender {
  return useSyncExternalStore(subscribe, getSubtitleRender);
}
