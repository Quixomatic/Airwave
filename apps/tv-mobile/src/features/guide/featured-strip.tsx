import { Info, Maximize, Play, Settings } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import type { GuideGridChannel, GuideGridProgram } from "@/lib/api";

import { Badges } from "./badges";
import { useGuideTokens } from "./guide-tokens";
import { channelIcon, fmtTime, hexA } from "./layout";

/**
 * A compact FeaturedPanel (tv-native's guide header) for the strip under the docked player. It follows guide focus:
 * the channel, the program and its episode, the badges, the time range with "24m left" / "Starts …", and the progress
 * track. The buttons: details, watch (or full screen when that channel is playing), and app Settings.
 */
export function FeaturedStrip({ channel, program, accent, now, playing, onInfo, onWatch, onSettings }: { channel: GuideGridChannel; program: GuideGridProgram; accent: string; now: Date; playing: boolean; onInfo: () => void; onWatch: () => void; onSettings: () => void }) {
  const tk = useGuideTokens();
  const f = tk.featured;
  const g = program.guide;
  const start = new Date(program.startsAt);
  const end = new Date(start.getTime() + program.durationSeconds * 1000);
  let status = "";
  let pct = 0;
  if (now < start) status = `Starts ${fmtTime(start)}`;
  else if (now >= end) {
    status = "Ended";
    pct = 100;
  } else {
    status = `${Math.round((end.getTime() - now.getTime()) / 60_000)}m left`;
    pct = ((now.getTime() - start.getTime()) / (end.getTime() - start.getTime())) * 100;
  }
  const isEpisode = !!g.showTitle && g.season != null && g.episode != null;
  const Icon = channelIcon(channel.icon ?? channel.package?.icon);
  const btn = { width: 34, height: 34, alignItems: "center" as const, justifyContent: "center" as const };

  return (
    <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: f.rule }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: hexA(accent, tk.circle.fillA), borderWidth: 1, borderColor: hexA(accent, tk.circle.borderA) }}>
          <Icon size={13} color={accent} />
        </View>
        <Text style={{ fontSize: 14, fontWeight: "700", color: hexA(accent, f.numberA) }}>{channel.number}</Text>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, fontWeight: "700", color: accent }}>
          {channel.name}
        </Text>
        <Pressable onPress={onInfo} hitSlop={6} style={btn} accessibilityLabel="Program details">
          <Info size={18} color="#dfe4ec" />
        </Pressable>
        <Pressable onPress={onWatch} hitSlop={6} style={btn} accessibilityLabel={playing ? "Full screen" : `Watch ${channel.name}`}>
          {playing ? <Maximize size={17} color="#dfe4ec" /> : <Play size={17} color="#dfe4ec" />}
        </Pressable>
        <Pressable onPress={onSettings} hitSlop={6} style={btn} accessibilityLabel="Settings">
          <Settings size={18} color="#dfe4ec" />
        </Pressable>
      </View>
      <View style={{ height: 1, backgroundColor: f.rule, marginVertical: 8 }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, fontWeight: "700", color: f.title }}>
          {isEpisode ? g.showTitle : g.title}
          {isEpisode && <Text style={{ fontSize: 14, fontWeight: "400", color: f.episode }}> S{g.season}, E{g.episode}{g.title ? ` · ${g.title}` : ""}</Text>}
        </Text>
        <Badges guide={g} />
      </View>
      <View style={{ marginTop: 7, flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 12, color: f.meta }}>{fmtTime(start)} - {fmtTime(end)}</Text>
        <Text style={{ fontSize: 12, color: f.status }}>{status}</Text>
      </View>
      <View style={{ marginTop: 6, height: 4, borderRadius: 999, backgroundColor: f.track, overflow: "hidden" }}>
        <View style={{ height: "100%", borderRadius: 999, backgroundColor: accent, width: `${pct}%` }} />
      </View>
    </View>
  );
}
