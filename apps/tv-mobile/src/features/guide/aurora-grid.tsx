import { LinearGradient } from "expo-linear-gradient";
import { Heart } from "lucide-react-native";
import { memo, useMemo, useRef } from "react";
import { Animated, Pressable, ScrollView, Text, View } from "react-native";

import type { GuideGridChannel, GuideGridProgram } from "@/lib/api";
import { accentOf, channelTint } from "@/lib/tint";

import { cellBox, liveFill, MIN, timelineOrigin, type Lane } from "./geometry";
import { useGuideTokens } from "./guide-tokens";
import { CELL_GAP, channelIcon, fmtDay, fmtTime, HEADER_H, hexA, RAIL_W, ROW_H, subLine, TIMELINE } from "./layout";

export type Zone = "grid" | "rail";
export type GridFocus = { channelId: string | null; programId: string | null; zone: Zone };

export const channelAccent = (c: GuideGridChannel, index: number) => channelTint(c) ?? accentOf(index);

/**
 * The Aurora guide on a phone: tv-native's Row (rail + lane cells) and TimeHeader, drawn with the same guide tokens,
 * rearranged for a portrait screen. The rail and the time header stay pinned while the lanes scroll sideways.
 * Touch works as on tv-native: tap a cell to focus it, tap it again to tune; tap a rail to focus it, again to
 * toggle the favorite.
 */
export function AuroraGrid({
  channels,
  now,
  favoriteIds,
  focus,
  onCellPress,
  onRailPress,
}: {
  channels: GuideGridChannel[];
  now: Date;
  favoriteIds: Set<string>;
  focus: GridFocus;
  onCellPress: (channel: GuideGridChannel, program: GuideGridProgram) => void;
  onRailPress: (channel: GuideGridChannel) => void;
}) {
  const tk = useGuideTokens();
  const { leadMin, windowMin, ppm } = TIMELINE;
  const T0 = useMemo(() => timelineOrigin(now, leadMin), [now, leadMin]);
  const laneW = windowMin * ppm;
  const lane = useMemo<Lane>(() => ({ T0, ppm, laneW, gap: CELL_GAP, windowMin }), [T0, ppm, laneW, windowMin]);
  const nowX = ((now.getTime() - T0.getTime()) / MIN) * ppm;
  const scrollX = useRef(new Animated.Value(0)).current;
  const ticks = Array.from({ length: Math.ceil(windowMin / 30) + 1 }, (_, i) => new Date(T0.getTime() + i * 30 * MIN));

  return (
    <View style={{ flex: 1 }}>
      {/* TimeHeader: the day over the rail, half-hour ticks across the lanes, and the red now-marker triangle. */}
      <View style={{ height: HEADER_H, flexDirection: "row", backgroundColor: tk.bg, zIndex: 2 }}>
        <View style={{ width: RAIL_W, justifyContent: "center", paddingLeft: 12, backgroundColor: tk.bg, zIndex: 3 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: tk.headerDay }}>{fmtDay(T0)}</Text>
        </View>
        <View style={{ flex: 1, overflow: "hidden" }}>
          <Animated.View style={{ width: laneW, height: HEADER_H, transform: [{ translateX: Animated.multiply(scrollX, -1) }] }}>
            {ticks.map((t, i) => (
              <Text key={i} style={{ position: "absolute", left: i * 30 * ppm, top: 9, fontSize: 13, fontWeight: "600", color: tk.headerTick }}>
                {fmtTime(t)}
              </Text>
            ))}
            {nowX >= 0 && nowX <= laneW && (
              <View style={{ position: "absolute", bottom: 0, left: nowX - 6, width: 0, height: 0, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 9, borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: tk.now }} />
            )}
          </Animated.View>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: "row" }}>
          <View style={{ width: RAIL_W }}>
            {channels.map((c, i) => (
              <RailMemo key={c.id} channel={c} accent={channelAccent(c, i)} focused={focus.channelId === c.id} railFocused={focus.channelId === c.id && focus.zone === "rail"} favorited={favoriteIds.has(c.id)} onPress={onRailPress} />
            ))}
          </View>
          <Animated.ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true })}
          >
            <View style={{ width: laneW }}>
              {channels.map((c, i) => (
                <LaneMemo
                  key={c.id}
                  channel={c}
                  accent={channelAccent(c, i)}
                  focusedProgramId={focus.channelId === c.id && focus.zone === "grid" ? focus.programId : null}
                  lane={lane}
                  now={now}
                  nowX={nowX}
                  onPress={onCellPress}
                />
              ))}
            </View>
          </Animated.ScrollView>
        </View>
      </ScrollView>
    </View>
  );
}

function Rail({ channel, accent, focused, railFocused, favorited, onPress }: { channel: GuideGridChannel; accent: string; focused: boolean; railFocused: boolean; favorited: boolean; onPress: (c: GuideGridChannel) => void }) {
  const tk = useGuideTokens();
  const Icon = channelIcon(channel.icon ?? channel.package?.icon);
  const circle = 30;
  return (
    <Pressable onPress={() => onPress(channel)} style={{ height: ROW_H, borderTopWidth: 1, borderTopColor: tk.rowBorder, paddingTop: 9, paddingBottom: 8, paddingLeft: 11, paddingRight: 10, justifyContent: "space-between", backgroundColor: focused ? hexA(accent, tk.railFocusAlpha) : tk.bg }}>
      {focused && <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, backgroundColor: accent }} />}
      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" }}>
        <View style={{ width: circle, height: circle, borderRadius: circle / 2, alignItems: "center", justifyContent: "center", backgroundColor: hexA(accent, tk.circle.fillA), borderWidth: railFocused ? tk.ringW : 1, borderColor: railFocused ? tk.ring : hexA(accent, tk.circle.borderA) }}>
          {railFocused ? <Heart size={15} color={favorited ? tk.fav : tk.heartOff} fill={favorited ? tk.fav : "none"} /> : <Icon size={15} color={accent} />}
          {favorited && !railFocused && (
            <View style={{ position: "absolute", right: -4, bottom: -4 }}>
              <Heart size={11} color={tk.fav} fill={tk.fav} />
            </View>
          )}
        </View>
        <Text style={{ fontSize: 16, fontWeight: tk.numberWeight, color: focused ? tk.numberFocused : tk.number }}>{channel.number}</Text>
      </View>
      <Text numberOfLines={2} style={{ fontSize: 10.5, lineHeight: 12.6, color: tk.name }}>
        {channel.name}
      </Text>
    </Pressable>
  );
}
const RailMemo = memo(Rail);

function Lane({ channel, accent, focusedProgramId, lane, now, nowX, onPress }: { channel: GuideGridChannel; accent: string; focusedProgramId: string | null; lane: Lane; now: Date; nowX: number; onPress: (c: GuideGridChannel, p: GuideGridProgram) => void }) {
  const tk = useGuideTokens();
  return (
    <View style={{ height: ROW_H, borderTopWidth: 1, borderTopColor: tk.rowBorder }}>
      {channel.programs.map((p) => {
        const box = cellBox(p, lane);
        if (!box) return null;
        const { left, width } = box;
        const selected = p.id === focusedProgramId;
        const startMs = new Date(p.startsAt).getTime();
        const live = now.getTime() >= startMs && now.getTime() < startMs + p.durationSeconds * 1000;
        const fillPct = liveFill(nowX, left, width);
        const fillA = hexA(accent, tk.liveFill.elapsed);
        const fillB = hexA(accent, tk.liveFill.remain);
        return (
          <Pressable
            key={p.id}
            onPress={() => onPress(channel, p)}
            style={{ position: "absolute", top: 3, left, width, height: ROW_H - 7, borderRadius: tk.cellRadius, overflow: "hidden", borderWidth: selected ? tk.ringW : tk.cellBorderW, borderColor: selected ? tk.ring : tk.cellBorder, backgroundColor: live ? tk.liveCellBg : tk.cellBg, zIndex: selected ? 4 : 1 }}
          >
            {live && <LinearGradient colors={[fillA, fillA, fillB, fillB]} locations={[0, fillPct, fillPct, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />}
            {live && <View style={{ position: "absolute", left: 3, top: 8, bottom: 8, width: tk.liveBar.w, borderRadius: tk.liveBar.r, backgroundColor: accent }} />}
            <View style={{ paddingTop: 9, paddingHorizontal: 10 }}>
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: tk.titleWeight, color: tk.title }}>
                {p.guide.showTitle ?? p.guide.title}
              </Text>
              <Text numberOfLines={1} style={{ marginTop: 4, fontSize: 11, color: tk.sub }}>
                {subLine(p.guide)}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
const LaneMemo = memo(Lane);
