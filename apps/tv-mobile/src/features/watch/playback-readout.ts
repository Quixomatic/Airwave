import type { Delivery } from "./use-tv-player";

/** One chip in the Info panel's "Playback" row. `accent` chips are tinted; `sub` is Plex's copy/transcode call. */
export type ReadoutChip = { main: string; sub?: string | null; accent?: boolean };

const MODE_LABEL: Record<Delivery["mode"], string> = {
  direct: "Direct Play",
  http: "Progressive Transcode",
  hls: "HLS Transcode",
};
const CONN_LABEL: Record<NonNullable<Delivery["connection"]>, string> = {
  local: "Local",
  remote: "Remote",
  relay: "Relay",
};

/** tv-native's Playback readout as chips: mode, container, video and audio codec with their decision, subtitle, connection. */
export function playbackReadout(d: Delivery): ReadoutChip[] {
  const chips: ReadoutChip[] = [{ main: MODE_LABEL[d.mode], accent: true }];
  if (d.container) chips.push({ main: d.container.toUpperCase() });
  if (d.videoCodec) chips.push({ main: d.videoCodec.toUpperCase(), sub: d.videoDecision });
  if (d.audioCodec) chips.push({ main: d.audioCodec.toUpperCase(), sub: d.audioDecision });
  if (d.subtitle) chips.push({ main: `${d.subtitle.codec} subs`.toUpperCase(), sub: d.subtitle.how === "native" ? "native" : "burned in" });
  if (d.connection) chips.push({ main: CONN_LABEL[d.connection].toUpperCase(), accent: d.connection !== "local" });
  return chips;
}
