/**
 * Which of the browser's `<video>.audioTracks` to try, in order, for the server's `directAudio` instruction.
 *
 * The server names the track by its index among the tracks this device decodes (`audioIndex`), but a panel can reorder
 * or hide tracks, so that index is trusted only when the browser's track there is in the requested language (or names
 * none). Then come every other track in that language, then tracks with no language. A track in another language is
 * never tried while a same-language one exists; only when the browser names no matching language at all does every
 * track become a candidate, the server's index first (the panel's labels are then useless). The player enables the first and, on a decode error,
 * falls through to the next before dropping to HLS.
 */
export function directAudioCandidates(
  trackLangs: readonly string[],
  want: { audioIndex: number; lang: string; langBase?: string },
): number[] {
  const n = trackLangs.length;
  if (n === 0) return [];
  const base = (want.langBase ?? want.lang.slice(0, 2)).toLowerCase();
  const full = want.lang.toLowerCase();
  const primary = (l: string) => l.toLowerCase().split("-")[0] ?? "";
  const unknown = (l: string) => ["", "und", "unknown"].includes(primary(l));
  const matches = (l: string) => !!base && (primary(l) === base || primary(l) === full);
  const ordered: number[] = [];
  const add = (i: number) => {
    if (!ordered.includes(i)) ordered.push(i);
  };
  if (!trackLangs.some(matches)) {
    if (want.audioIndex >= 0 && want.audioIndex < n) add(want.audioIndex);
    for (let i = 0; i < n; i++) add(i);
    return ordered;
  }
  const at = trackLangs[want.audioIndex];
  if (at != null && (matches(at) || unknown(at))) add(want.audioIndex);
  trackLangs.forEach((l, i) => matches(l) && add(i));
  trackLangs.forEach((l, i) => unknown(l) && add(i));
  return ordered;
}
