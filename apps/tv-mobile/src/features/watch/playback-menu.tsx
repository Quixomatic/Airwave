import { Check, X } from "lucide-react-native";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Track } from "@/lib/api";
import { C } from "@/lib/theme";

type Item = { value: string; label: string };

/**
 * The full-screen Playback menu (the sliders button): tv-native's three pickers in one sheet. Subtitles list the
 * program's real tracks (Off first), audio lists its tracks (Default first), and stream quality is the server's
 * ladder from /api/v1/qualities. Choices go through the same player options tv-native uses, so the server decides
 * direct play, native subtitles or a burn-in transcode.
 */
export function PlaybackMenu({ tracks, qualities, quality, audioStreamId, subtitleStreamId, onSelectQuality, onSelectAudio, onSelectSub, onClose }: { tracks: { audio: Track[]; subtitle: Track[] }; qualities: { id: string; label: string }[]; quality: string; audioStreamId?: string; subtitleStreamId?: string; onSelectQuality: (id: string) => void; onSelectAudio: (id?: string) => void; onSelectSub: (id: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const subs: Item[] = [{ value: "off", label: "Off" }, ...tracks.subtitle.map((t) => ({ value: t.id, label: t.label }))];
  const audio: Item[] = [{ value: "", label: "Default" }, ...tracks.audio.map((t) => ({ value: t.id, label: t.label }))];
  const quals: Item[] = qualities.map((q) => ({ value: q.id, label: q.label }));
  const section = (title: string, items: Item[], current: string, pick: (v: string) => void) => (
    <View style={{ marginTop: 14 }}>
      <Text style={{ fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: C.subtleFg, marginBottom: 6, marginLeft: 4 }}>{title}</Text>
      <View style={{ borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: C.border, backgroundColor: "#0f1626" }}>
        {items.map((it, i) => (
          <Pressable key={it.value || "default"} onPress={() => pick(it.value)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, minHeight: 46, borderTopWidth: i ? 1 : 0, borderTopColor: C.border, opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ flex: 1, fontSize: 14, color: C.fg }}>{it.label}</Text>
            {it.value === current && <Check size={18} color={C.accent} />}
          </Pressable>
        ))}
      </View>
    </View>
  );
  return (
    <Modal transparent animationType="fade" supportedOrientations={["landscape", "portrait"]} onRequestClose={onClose}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)" }} onPress={onClose} />
        <View style={{ width: 380, backgroundColor: C.card, borderLeftWidth: 1, borderColor: C.border, paddingTop: 14, paddingRight: Math.max(insets.right, 16), paddingLeft: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: "700", color: C.fg }}>Playback</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <X size={20} color="#dfe4ec" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
            {section("Subtitles", subs, subtitleStreamId ?? "off", (v) => onSelectSub(v))}
            {section("Audio", audio, audioStreamId ?? "", (v) => onSelectAudio(v || undefined))}
            {quals.length > 0 && section("Stream quality", quals, quality, onSelectQuality)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
