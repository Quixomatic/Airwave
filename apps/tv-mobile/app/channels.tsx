import { useRouter } from "expo-router";
import { useEffect, useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Logo } from "@/components/logo";
import { accentForChannel } from "@/features/watch/accent";
import { usePlayer } from "@/features/watch/player-context";
import { useGuide } from "@/hooks/queries";
import type { GuideGridChannel } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { syncPlaybackPrefs } from "@/lib/playback-prefs";
import { C } from "@/lib/theme";

/**
 * Phase 1 stand-in for the guide: the lineup with what's on now, tap to watch full screen. The portrait aurora
 * grid with the docked player replaces it in Phase 2.
 */
export default function Channels() {
  const router = useRouter();
  const player = usePlayer();
  const { data, error, isLoading, refetch } = useGuide(180);
  const channels = useMemo(() => [...(data?.channels ?? [])].sort((a, b) => a.number - b.number), [data]);

  // Playback language preferences follow the person between devices: sync them when the lineup opens (tv-native does
  // this when its guide opens).
  useEffect(() => {
    void syncPlaybackPrefs();
  }, []);

  const signOut = () => void setToken(null).then(() => router.replace("/"));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 }}>
        <Logo width={44} wordmark />
        <View style={{ flexDirection: "row", gap: 16 }}>
          <Pressable onPress={() => router.push("/diagnostic")} hitSlop={8}>
            <Text style={{ color: C.mutedFg, fontSize: 13 }}>Capability check</Text>
          </Pressable>
          <Pressable onPress={signOut} hitSlop={8}>
            <Text style={{ color: C.mutedFg, fontSize: 13 }}>Sign out</Text>
          </Pressable>
        </View>
      </View>
      {isLoading && !data ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={C.accent} />
      ) : error && !data ? (
        <View style={{ alignItems: "center", gap: 12, marginTop: 40, paddingHorizontal: 24 }}>
          <Text style={{ color: C.mutedFg, textAlign: "center" }}>Couldn't load the guide from the server.</Text>
          <Pressable onPress={() => void refetch()}>
            <Text style={{ color: C.accent, fontWeight: "600" }}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList data={channels} keyExtractor={(c) => c.id} renderItem={({ item }) => <Row channel={item} onPress={() => player.tune(item.id)} />} ListEmptyComponent={<Text style={{ color: C.mutedFg, textAlign: "center", marginTop: 40 }}>No channels yet.</Text>} />
      )}
    </SafeAreaView>
  );
}

function Row({ channel, onPress }: { channel: GuideGridChannel; onPress: () => void }) {
  const accent = accentForChannel(channel);
  const now = Date.now();
  const prog = channel.programs.find((p) => {
    const s = new Date(p.startsAt).getTime();
    return now >= s && now < s + p.durationSeconds * 1000;
  });
  const g = prog?.guide;
  const title = g ? (g.showTitle ?? g.title) : "—";
  const pct = prog ? Math.max(0, Math.min(1, (now - new Date(prog.startsAt).getTime()) / (prog.durationSeconds * 1000))) : 0;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: "rgba(148,163,184,0.12)", opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ width: 36, fontSize: 16, fontWeight: "700", color: accent, textAlign: "right" }}>{channel.number}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "600", color: C.fg }}>{title}</Text>
        <Text numberOfLines={1} style={{ fontSize: 12, color: C.mutedFg, marginTop: 2 }}>{channel.name}</Text>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.1)", marginTop: 6, overflow: "hidden" }}>
          <View style={{ height: "100%", width: `${pct * 100}%`, backgroundColor: accent }} />
        </View>
      </View>
    </Pressable>
  );
}
