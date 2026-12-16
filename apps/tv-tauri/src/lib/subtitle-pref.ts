import { getVal, setVal } from "./store";

/**
 * How this device shows subtitles. "auto" lets the server deliver a subtitle for mpv to draw itself whenever the
 * program direct-plays (no transcode); "burn" always asks Plex to burn it into the video, the pre-contract
 * behavior, kept as an escape hatch.
 */
export type SubtitleRender = "auto" | "burn";

const KEY = "airwave.subtitleRender";

export function getSubtitleRender(): SubtitleRender {
  return getVal(KEY) === "burn" ? "burn" : "auto";
}

export function setSubtitleRender(mode: SubtitleRender): void {
  setVal(KEY, mode);
}

const CARRY_KEY = "airwave.subtitleCarry";

/** "Keep my subtitle choice between programs" (default on): ask the next program for the same subtitle language. */
export function getSubtitleCarry(): boolean {
  return getVal(CARRY_KEY) !== "off";
}

export function setSubtitleCarry(on: boolean): void {
  setVal(CARRY_KEY, on ? "on" : "off");
}

/** What libmpv (with libass) renders: every embedded text and image format, and Plex's text sidecars. */
export const MPV_SUBTITLE_CAPS = ["embedded-text", "embedded-image", "sidecar-srt", "sidecar-ass", "sidecar-vtt"];
