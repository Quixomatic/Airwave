/**
 * The starting stream quality for a new channel: the person's cellular preset while the phone is on cellular, else
 * "original" (direct play when the phone can decode it). A quality picked in the player still wins for the session.
 * No react-native imports, so bun can test it.
 */
export const DEFAULT_CELLULAR_QUALITY = "original";

export function startingQuality(cellularPreset: string, onCellular: boolean): string {
  return onCellular && cellularPreset ? cellularPreset : "original";
}
