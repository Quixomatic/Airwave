import { Heart, Play, X } from "lucide-react-native";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { GuideGridChannel, GuideGridProgram } from "@/lib/api";
import { C } from "@/lib/theme";

import { Badges } from "./badges";
import { useGuideTokens } from "./guide-tokens";
import { fmtTime } from "./layout";

/** Program details as a bottom sheet: title, episode, meta, badges, summary, and Watch / favorite. */
export function ProgramSheet({ channel, program, accent, favorited, now, onWatch, onToggleFavorite, onClose }: { channel: GuideGridChannel; program: GuideGridProgram; accent: string; favorited: boolean; now: Date; onWatch: () => void; onToggleFavorite: () => void; onClose: () => void }) {
  const tk = useGuideTokens();
  const insets = useSafeAreaInsets();
  const g = program.guide;
  const start = new Date(program.startsAt);
  const end = new Date(start.getTime() + program.durationSeconds * 1000);
  const onNow = now >= start && now < end;
  const ended = now >= end;
  const isEpisode = !!g.showTitle && g.season != null && g.episode != null;
  const meta = [g.year != null ? String(g.year) : null, g.contentRating ?? null, `${fmtTime(start)} - ${fmtTime(end)}`].filter(Boolean).join("  ·  ");

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)" }} onPress={onClose} />
      <View style={{ maxHeight: "80%", backgroundColor: C.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, borderColor: C.border, paddingBottom: insets.bottom + 16 }}>
        <View style={{ alignSelf: "center", width: 38, height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.25)", marginTop: 8 }} />
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 10 }}>
          <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: accent }}>{channel.number} · {channel.name}</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <X size={20} color="#dfe4ec" />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, gap: 8 }}>
          <Text style={{ fontSize: 20, fontWeight: "800", color: tk.featured.title }}>{isEpisode ? g.showTitle : g.title}</Text>
          {isEpisode && <Text style={{ fontSize: 14, color: tk.featured.episode }}>S{g.season}, E{g.episode}{g.title ? ` · ${g.title}` : ""}</Text>}
          <Text style={{ fontSize: 13, color: tk.featured.meta }}>{meta}</Text>
          <Badges guide={g} />
          {g.genres?.length ? <Text style={{ fontSize: 12, color: tk.featured.tagline }}>{g.genres.slice(0, 3).join(" · ")}</Text> : null}
          <Text style={{ fontSize: 14, lineHeight: 21, color: tk.featured.summary }}>{g.summary ?? "No summary for this one."}</Text>
          <Pressable onPress={onWatch} disabled={!onNow} style={{ marginTop: 8, minHeight: 50, borderRadius: 14, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", backgroundColor: C.accent, opacity: onNow ? 1 : 0.5 }}>
            {onNow && <Play size={18} color="#04060c" />}
            <Text style={{ fontSize: 16, fontWeight: "700", color: "#04060c" }}>{onNow ? "Watch now" : ended ? `Ended at ${fmtTime(end)}` : `Starts at ${fmtTime(start)}`}</Text>
          </Pressable>
          <Pressable onPress={onToggleFavorite} style={{ minHeight: 48, borderRadius: 14, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(148,163,184,0.25)" }}>
            <Heart size={17} color={tk.fav} fill={favorited ? tk.fav : "none"} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: C.fg }}>{favorited ? "Remove from favorites" : "Add to favorites"}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}
