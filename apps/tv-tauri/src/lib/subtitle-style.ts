import { mpv } from "../features/watch/mpv";
import { getVal, setVal } from "./store";
import { mpvSubtitleProps, parseSubtitleStyle, type SubtitleStyle } from "./subtitle-style-core";

export * from "./subtitle-style-core";

const KEY = "airwave.subtitleStyle";

// The session's value, so a change holds even when the browser-dev localStorage fallback can't save it.
let style: SubtitleStyle | null = null;

export function getSubtitleStyle(): SubtitleStyle {
  style ??= parseSubtitleStyle(getVal(KEY));
  return style;
}

/** Save the style and restyle mpv's subtitles right away (no reload; mpv is the one full-window player). */
export function setSubtitleStyle(next: SubtitleStyle): void {
  style = next;
  setVal(KEY, JSON.stringify(next));
  applySubtitleStyle();
}

/** Hand the saved style to mpv. Called once at startup, then on every change. */
export function applySubtitleStyle(): void {
  mpv.setSubtitleStyle(mpvSubtitleProps(getSubtitleStyle())).catch(() => {
    /* no mpv (browser dev, or the player failed to start): nothing to style */
  });
}
