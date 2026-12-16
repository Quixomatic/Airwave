/**
 * "Keep my subtitle choice between programs" (default on). When on, the player echoes the language and label of the
 * subtitle the server last said was on, and the server shows the best track in that language on the next program
 * (whose stream ids all differ). Off: a choice applies to the program it was made on. Device-local.
 */
const KEY = "airwave.subtitleCarry";

export function getSubtitleCarry(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSubtitleCarry(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable: the default stays in effect.
  }
}
