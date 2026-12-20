import { useFocusEffect, useRouter } from "expo-router";
import { Settings as SettingsIcon } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, type ViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuroraGrid, channelAccent, type GridFocus } from "@/features/guide/aurora-grid";
import { FeaturedStrip } from "@/features/guide/featured-strip";
import { liveProgramIndex } from "@/features/guide/geometry";
import { useGuideTokens } from "@/features/guide/guide-tokens";
import { ProgramSheet } from "@/features/guide/program-sheet";
import { usePlayer } from "@/features/watch/player-context";
import { useFavorites, useGuide, usePackages, useSetFavorite } from "@/hooks/queries";
import type { GuideGridChannel, GuideGridProgram } from "@/lib/api";
import { syncPlaybackPrefs } from "@/lib/playback-prefs";
import { accentVivid } from "@/lib/accent-palette";
import { C } from "@/lib/theme";

type Lens = { type: "all" } | { type: "favorites" } | { type: "package"; id: string };

/**
 * The phone guide: the docked player at the top (the persistent PlayerHost draws into the slot measured here), the
 * featured strip that follows focus, the lens slider, then tv-native's aurora grid.
 */
export default function Guide() {
  const router = useRouter();
  const player = usePlayer();
  const tk = useGuideTokens();
  const { data, error, isLoading, refetch, dataUpdatedAt } = useGuide(180);
  const { data: favData } = useFavorites();
  const { data: pkgData } = usePackages();
  const setFavorite = useSetFavorite();
  const favoriteIds = useMemo(() => new Set(favData?.channelIds ?? []), [favData?.channelIds]);

  // The clock the grid draws "now" from: the server's time at the last fetch, advanced locally.
  const offsetRef = useRef(0);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (data?.serverTime) offsetRef.current = new Date(data.serverTime).getTime() - dataUpdatedAt;
    setNow(new Date(Date.now() + offsetRef.current));
  }, [data?.serverTime, dataUpdatedAt]);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date(Date.now() + offsetRef.current)), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    void syncPlaybackPrefs();
  }, []);

  const [lens, setLens] = useState<Lens>({ type: "all" });
  const channels = useMemo(() => {
    const all = data?.channels ?? [];
    if (lens.type === "favorites") return all.filter((c) => favoriteIds.has(c.id));
    if (lens.type === "package") return all.filter((c) => c.package?.id === lens.id);
    return all;
  }, [data, lens, favoriteIds]);

  const [storedFocus, setFocus] = useState<GridFocus>({ channelId: null, programId: null, zone: "grid" });
  // A filter can hide the focused channel: fall back to the first visible one everywhere (strip, grid, taps).
  const focus = useMemo<GridFocus>(
    () => (channels.some((c) => c.id === storedFocus.channelId) ? storedFocus : { channelId: channels[0]?.id ?? null, programId: null, zone: "grid" }),
    [channels, storedFocus],
  );
  const focusedIndex = Math.max(0, channels.findIndex((c) => c.id === focus.channelId));
  const focusedChannel = channels[focusedIndex];
  const focusedProgram = useMemo(() => {
    if (!focusedChannel) return undefined;
    return focusedChannel.programs.find((p) => p.id === focus.programId) ?? focusedChannel.programs[liveProgramIndex(focusedChannel.programs, now.getTime())];
  }, [focusedChannel, focus.programId, now]);

  const watch = useCallback(
    (channel: GuideGridChannel) => {
      if (player.playingChannelId === channel.id) player.goFull();
      else player.tune(channel.id);
    },
    [player],
  );

  // tv-native's touch model: tap to focus, tap the focused thing again to act on it.
  const onCellPress = useCallback(
    (channel: GuideGridChannel, program: GuideGridProgram) => {
      if (focus.zone === "grid" && focus.channelId === channel.id && (focus.programId === program.id || (!focus.programId && focusedProgram?.id === program.id))) watch(channel);
      else setFocus({ channelId: channel.id, programId: program.id, zone: "grid" });
    },
    [focus, focusedProgram, watch],
  );
  const onRailPress = useCallback(
    (channel: GuideGridChannel) => {
      if (focus.zone === "rail" && focus.channelId === channel.id) setFavorite.mutate({ channelId: channel.id, favorite: !favoriteIds.has(channel.id) });
      else setFocus({ channelId: channel.id, programId: null, zone: "rail" });
    },
    [focus, favoriteIds, setFavorite],
  );

  // The docked player's slot: measured and handed to the persistent player, which draws the video there.
  const slotRef = useRef<ViewInstance>(null);
  const docked = player.playingChannelId != null;
  // Only while the guide is the focused screen: a pushed screen (Settings) keeps the guide mounted, and the docked
  // video must not draw over it. Blur clears the slot (the player hides, audio keeps playing); focus measures again.
  const focusedRef = useRef(true);
  const measureSlot = useCallback(() => {
    if (!focusedRef.current) return;
    slotRef.current?.measureInWindow((x, y, width, height) => {
      if (focusedRef.current && width > 0 && height > 0) player.setMiniSlot({ x, y, width, height });
    });
  }, [player]);
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      const t = setTimeout(measureSlot, 50);
      return () => {
        focusedRef.current = false;
        clearTimeout(t);
        player.setMiniSlot(null);
      };
    }, [measureSlot, player]),
  );
  useEffect(() => {
    if (!docked) return;
    const t = setTimeout(measureSlot, 50);
    return () => clearTimeout(t);
  }, [docked, measureSlot]);
  useEffect(() => () => player.setMiniSlot(null), [player]);

  const [sheet, setSheet] = useState<{ channel: GuideGridChannel; program: GuideGridProgram } | null>(null);

  const lenses: { key: string; label: string; lens: Lens; accent?: string }[] = [
    { key: "all", label: "All", lens: { type: "all" } },
    { key: "fav", label: "♥ Favorites", lens: { type: "favorites" } },
    ...(pkgData?.packages ?? []).map((p) => ({ key: p.id, label: p.name, lens: { type: "package" as const, id: p.id }, accent: accentVivid(p.tint) })),
  ];
  const lensActive = (l: Lens) => l.type === lens.type && (l.type !== "package" || (lens.type === "package" && l.id === lens.id));

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: tk.bg }}>
      {docked && <View ref={slotRef} onLayout={measureSlot} style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" }} />}

      {!(focusedChannel && focusedProgram) && (
        <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 12, paddingTop: 6 }}>
          <Pressable onPress={() => router.push("/settings")} hitSlop={8} accessibilityLabel="Settings" style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
            <SettingsIcon size={20} color="#dfe4ec" />
          </Pressable>
        </View>
      )}
      {focusedChannel && focusedProgram && (
        <FeaturedStrip
          channel={focusedChannel}
          program={focusedProgram}
          accent={channelAccent(focusedChannel, focusedIndex)}
          now={now}
          playing={player.playingChannelId === focusedChannel.id}
          onInfo={() => setSheet({ channel: focusedChannel, program: focusedProgram })}
          onWatch={() => watch(focusedChannel)}
          onSettings={() => router.push("/settings")}
        />
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 14, paddingVertical: 8 }}>
        {lenses.map((l) => {
          const on = lensActive(l.lens);
          return (
            <Pressable key={l.key} onPress={() => setLens(l.lens)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? "rgba(74,159,224,0.5)" : C.border, backgroundColor: on ? "rgba(74,159,224,0.22)" : "#0f1626" }}>
              <Text style={{ fontSize: 12, fontWeight: "600", color: on ? C.fg : C.mutedFg }}>{l.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {isLoading && !data ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={C.accent} />
      ) : error && !data ? (
        <View style={{ alignItems: "center", gap: 12, marginTop: 40, paddingHorizontal: 24 }}>
          <Text style={{ color: C.mutedFg, textAlign: "center" }}>Couldn't load the guide from the server.</Text>
          <Pressable onPress={() => void refetch()}>
            <Text style={{ color: C.accent, fontWeight: "600" }}>Try again</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/settings")}>
            <Text style={{ color: C.mutedFg }}>Settings</Text>
          </Pressable>
        </View>
      ) : channels.length === 0 ? (
        <View style={{ alignItems: "center", marginTop: 60, paddingHorizontal: 30, gap: 6 }}>
          <Text style={{ fontSize: 16, fontWeight: "600", color: tk.ghost.title }}>{lens.type === "favorites" ? "No favorites yet" : lens.type === "package" ? "No channels in this filter" : "No channels yet"}</Text>
          <Text style={{ fontSize: 13, textAlign: "center", color: tk.ghost.sub }}>{lens.type === "favorites" ? "Tap a channel's rail, then tap it again to add it to your favorites." : lens.type === "package" ? "Try another filter." : "Once channels are set up on your server, they'll appear here."}</Text>
        </View>
      ) : (
        <AuroraGrid channels={channels} now={now} favoriteIds={favoriteIds} focus={focus} onCellPress={onCellPress} onRailPress={onRailPress} />
      )}

      {sheet && (
        <ProgramSheet
          channel={sheet.channel}
          program={sheet.program}
          accent={channelAccent(sheet.channel, Math.max(0, channels.indexOf(sheet.channel)))}
          favorited={favoriteIds.has(sheet.channel.id)}
          now={now}
          onWatch={() => {
            setSheet(null);
            watch(sheet.channel);
          }}
          onToggleFavorite={() => setFavorite.mutate({ channelId: sheet.channel.id, favorite: !favoriteIds.has(sheet.channel.id) })}
          onClose={() => setSheet(null)}
        />
      )}
    </SafeAreaView>
  );
}
