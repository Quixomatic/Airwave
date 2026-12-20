import { LinearGradient } from "expo-linear-gradient";
import { Text, View } from "react-native";

import type { GuideMeta } from "@/lib/api";

import { useGuideTokens } from "./guide-tokens";
import { audioBadge } from "./layout";

const is4K = (res?: string) => res === "4k";
const isHD = (res?: string) => !!res && res !== "sd" && res !== "480";

/** tv-native's FeaturedPanel badges (resolution, HDR/DV, audio, Atmos), from the guide tokens. */
export function Badges({ guide, size = 10 }: { guide: GuideMeta; size?: number }) {
  const tk = useGuideTokens();
  const audio = audioBadge(guide.audioChannels);
  return (
    <View style={{ flexDirection: "row", gap: 5 }}>
      {is4K(guide.resolution) ? <Badge label="4K" colors={tk.badge.res.grad} text={tk.badge.res.text} size={size} /> : isHD(guide.resolution) ? <Badge label="HD" colors={tk.badge.res.grad} text={tk.badge.res.text} size={size} /> : null}
      {guide.hdr && <Badge label={guide.hdr === "Dolby Vision" ? "DV" : "HDR"} colors={tk.badge.hdr.grad} text={tk.badge.hdr.text} size={size} />}
      {audio && <Badge label={audio} colors={tk.badge.audio.grad} text={tk.badge.audio.text} size={size} />}
      {guide.dynamicAudio && <Badge label={guide.dynamicAudio === "Atmos" ? "ATMOS" : guide.dynamicAudio} colors={tk.badge.audio.grad} text={tk.badge.audio.text} size={size} />}
    </View>
  );
}

function Badge({ label, colors, text, size }: { label: string; colors: readonly [string, string]; text: string; size: number }) {
  return (
    <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ borderRadius: 5, paddingVertical: 2, paddingHorizontal: 6 }}>
      <Text style={{ fontSize: size, fontWeight: "700", color: text }}>{label}</Text>
    </LinearGradient>
  );
}
