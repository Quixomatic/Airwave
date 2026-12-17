/**
 * "Keep my subtitle choice between programs" (default on). When on, the player echoes the language and label of the
 * subtitle the server last said was on, and the server shows the best track in that language on the next program
 * (whose stream ids all differ). Off: a choice applies to the program it was made on. Device-local; a change applies
 * for this session even if storage can't save it.
 */
const CARRY_KEY = "airwave.subtitleCarry";

let current: boolean | null = null;

export function getSubtitleCarry(): boolean {
  if (current != null) return current;
  try {
    current = localStorage.getItem(CARRY_KEY) !== "off";
  } catch {
    current = true;
  }
  return current;
}

export function setSubtitleCarry(on: boolean): void {
  current = on;
  try {
    localStorage.setItem(CARRY_KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable or full: the choice still holds for this session.
  }
}

/**
 * How this device shows subtitles. "auto" lets the server hand a sidecar subtitle to the <video> as a WebVTT
 * <track> when the program direct-plays (no transcode); every other subtitle is still burned in. "burn" always asks
 * Plex to burn it into the video, the pre-contract behavior, kept as an escape hatch.
 */
export type SubtitleRender = "auto" | "burn";

const RENDER_KEY = "airwave.subtitleRender";

export function getSubtitleRender(): SubtitleRender {
  try {
    return localStorage.getItem(RENDER_KEY) === "burn" ? "burn" : "auto";
  } catch {
    return "auto";
  }
}

export function setSubtitleRender(mode: SubtitleRender): void {
  try {
    localStorage.setItem(RENDER_KEY, mode);
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
}

/** What a browser <video> renders itself: WebVTT, which the server converts Plex's SRT sidecars to. Embedded and
 *  image subtitles can't be read out of a direct-played file, so they stay burned in. */
export const WEB_SUBTITLE_CAPS = ["sidecar-vtt"];
