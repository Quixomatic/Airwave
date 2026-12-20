import type { GuideChannel } from "@/lib/api";
import { channelVivid } from "@/lib/tint";

// Copied from apps/tv-native/src/features/watch/watch.tsx (accentForChannel): the vivid channel accent for chrome over video.
export const ACCENTS = ["#2f9e8f", "#4a9fe0", "#3b82f6", "#8b5cf6", "#3fa66a", "#d08b2f", "#d0587e", "#7c8aa3"];
export const accentForChannel = (channel?: Pick<GuideChannel, "number" | "tint" | "package">) =>
  (channel ? channelVivid(channel) : undefined) ?? (channel?.number == null ? "#3b82f6" : ACCENTS[channel.number % ACCENTS.length]!);
