/**
 * "Keep my subtitle choice between programs" (default on). When on, the player echoes the language and label of the
 * subtitle the server last said was on, and the server shows the best track in that language on the next program
 * (whose stream ids all differ). Off: a choice applies to the program it was made on. Device-local; a change applies
 * for this session even if storage can't save it.
 */
const KEY = "airwave.subtitleCarry";

let current: boolean | null = null;

export function getSubtitleCarry(): boolean {
  if (current != null) return current;
  try {
    current = localStorage.getItem(KEY) !== "off";
  } catch {
    current = true;
  }
  return current;
}

export function setSubtitleCarry(on: boolean): void {
  current = on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable or full: the choice still holds for this session.
  }
}
