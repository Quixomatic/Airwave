import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { liveProgramIndex } from "@/features/guide/geometry";
import { channelIcon, hexA } from "@/features/guide/layout";
import type { GuideGridChannel } from "@/lib/api";
import { channelVivid } from "@/lib/tint";
import { C } from "@/lib/theme";

/** The full-screen channel drawer: the lineup with what's on now, for surfing without leaving full screen. */
export function ChannelDrawer({ channels, currentId, onTune, onClose }: { channels: GuideGridChannel[]; currentId: string | null; onTune: (id: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const nowMs = Date.now();
  return (
    <Modal transparent animationType="fade" supportedOrientations={["landscape", "portrait"]} onRequestClose={onClose}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={{ width: 330, backgroundColor: "rgba(6,10,20,0.96)", borderLeftWidth: 1, borderColor: C.border, paddingTop: 14, paddingRight: Math.max(insets.right, 8) }}>
          <Text style={{ marginLeft: 14, marginBottom: 6, fontSize: 12, letterSpacing: 1, textTransform: "uppercase", color: C.mutedFg }}>Channels</Text>
          <ScrollView>
            {channels.map((c) => {
              const accent = channelVivid(c) ?? "#4a9fe0";
              const p = c.programs[liveProgramIndex(c.programs, nowMs)];
              const pct = p ? Math.max(0, Math.min(1, (nowMs - new Date(p.startsAt).getTime()) / (p.durationSeconds * 1000))) : 0;
              const Icon = channelIcon(c.icon ?? c.package?.icon);
              const on = c.id === currentId;
              return (
                <Pressable key={c.id} onPress={() => onTune(c.id)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: 1, borderTopColor: "rgba(148,163,184,0.12)", backgroundColor: on ? hexA(accent, 0.12) : "transparent", opacity: pressed ? 0.7 : 1 })}>
                  <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: hexA(accent, 0.2), borderWidth: 1, borderColor: hexA(accent, 0.35) }}>
                    <Icon size={15} color={accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: "600", color: C.fg }}>{c.number} · {p ? (p.guide.showTitle ?? p.guide.title) : "—"}</Text>
                    <Text numberOfLines={1} style={{ fontSize: 11, color: C.mutedFg }}>{c.name}</Text>
                    <View style={{ height: 3, marginTop: 5, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
                      <View style={{ height: "100%", width: `${pct * 100}%`, backgroundColor: accent }} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
