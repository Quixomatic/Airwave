/**
 * Restart, as tv-native's FeaturePanel control (use-tv-player `restart`): a program restarts from its scheduled
 * start through the effective-time clock; during a bumper there's no program to restart, so it goes live.
 */
export function restartTarget(current: { kind: "PROGRAM" | "BUMPER"; startS: number } | null, nowS: number): number | null {
  if (!current) return null;
  return current.kind === "BUMPER" ? nowS : current.startS;
}

/** The full-screen Restart press: a pending scrub (a step or a drag) is dropped first, so it can't commit afterwards. */
export function pressRestart(scrub: { cancel: () => void } | null | undefined, controls: { restart: () => void }) {
  scrub?.cancel();
  controls.restart();
}
