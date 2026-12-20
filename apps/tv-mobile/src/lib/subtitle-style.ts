// Copied from apps/tv-native/src/lib/subtitle-style.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMemo, useSyncExternalStore } from "react";

import { DEFAULT_SUBTITLE_STYLE, mpvSubtitleProps, parseSubtitleStyle, type SubtitleStyle } from "./subtitle-style-core";

export * from "./subtitle-style-core";

/**
 * How subtitles look when mpv draws them (size, color, background, position, ASS override). A per-device pref,
 * hydrated once at launch into a module var so reads are synchronous (the `subtitle-render-pref.ts` pattern). The
 * player gets it as mpv `sub-*` properties, which apply live: a change restyles the subtitle on screen.
 */
const KEY = "cg-subtitle-style";

let _style: SubtitleStyle = DEFAULT_SUBTITLE_STYLE;
const listeners = new Set<() => void>();

/** Seed the in-memory pref from AsyncStorage. Awaited at launch. Never throws: a storage failure keeps the default. */
export async function hydrateSubtitleStyle(): Promise<void> {
  try {
    _style = parseSubtitleStyle(await AsyncStorage.getItem(KEY));
  } catch {
    _style = DEFAULT_SUBTITLE_STYLE;
  }
  for (const l of [...listeners]) l();
}

export function getSubtitleStyle(): SubtitleStyle {
  return _style;
}

export function setSubtitleStyle(next: SubtitleStyle): void {
  _style = next;
  void AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  for (const l of [...listeners]) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSubtitleStyle(): SubtitleStyle {
  return useSyncExternalStore(subscribe, getSubtitleStyle);
}

/** The style as the `subtitleStyle` prop of `<MpvPlayerView>` (a stable object until the style changes). */
export function useMpvSubtitleStyle(): Record<string, string> {
  const style = useSubtitleStyle();
  return useMemo(() => Object.fromEntries(mpvSubtitleProps(style)), [style]);
}
