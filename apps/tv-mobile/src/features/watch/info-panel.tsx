import { Star } from "lucide-react-native";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";

import { Badges } from "@/features/guide/badges";
import { hexA } from "@/features/guide/layout";
import type { GuideMeta } from "@/lib/api";
import { C } from "@/lib/theme";

import { playbackReadout } from "./playback-readout";
import { describeTune, tuneTrace } from "./tune-trace";
import { glass } from "./use-auto-hide";
import type { Delivery } from "./use-tv-player";

/**
 * The full chrome's Info panel: tv-native's Info view (year, rating, critic score, runtime, summary, genres, cast,
 * director, studio, and the Playback readout) plus the program's quality badges, laid out for a landscape phone.
 */
export function InfoPanel({ guide: g, delivery, accent, onClose }: { guide: GuideMeta; delivery: Delivery | null; accent: string; onClose: () => void }) {
  const isEpisode = !!g.showTitle && g.season != null && g.episode != null;
  const details = [
    g.genres?.length ? { label: "Genres", value: g.genres.join(", ") } : null,
    g.cast?.length ? { label: "Cast", value: g.cast.join(", ") } : null,
    g.directors?.length ? { label: "Director", value: g.directors.join(", ") } : null,
    g.studio ? { label: "Studio", value: g.studio } : null,
  ].filter((d): d is { label: string; value: string } => !!d);
  const tunes = tuneTrace.recent();
  const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  return (
    <Modal transparent animationType="fade" supportedOrientations={["landscape", "portrait"]} onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }} onPress={onClose}>
        <View style={[{ width: "78%", maxHeight: "86%", borderRadius: 16, backgroundColor: C.card }, glass]}>
          <ScrollView contentContainerStyle={{ padding: 18 }}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#f1f5f9" }}>{isEpisode ? g.showTitle : g.title}</Text>
            {isEpisode && <Text style={{ marginTop: 2, fontSize: 14, color: "#c3c9d4" }}>S{g.season}, E{g.episode}{g.title ? ` · ${g.title}` : ""}</Text>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, marginTop: 8 }}>
              {g.year != null && <Text style={{ fontSize: 13, color: "#c3c9d4" }}>{g.year}</Text>}
              {g.contentRating && (
                <View style={{ paddingVertical: 1, paddingHorizontal: 7, borderRadius: 5, backgroundColor: "rgba(148,163,184,0.18)" }}>
                  <Text style={{ fontSize: 12, color: "#c3c9d4" }}>{g.contentRating}</Text>
                </View>
              )}
              {g.criticRating != null && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Star size={13} color="#f0a92a" fill="#f0a92a" />
                  <Text style={{ fontSize: 12, color: "#c3c9d4" }}>{g.criticRating.toFixed(1)}</Text>
                </View>
              )}
              {g.durationMs ? <Text style={{ fontSize: 13, color: "#c3c9d4" }}>{Math.round(g.durationMs / 60000)} min</Text> : null}
              <Badges guide={g} size={10} />
            </View>
            {g.summary && <Text style={{ marginTop: 10, fontSize: 14, lineHeight: 21, color: "#dfe4ec" }}>{g.summary}</Text>}
            {details.length > 0 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 10, marginTop: 14 }}>
                {details.map((d) => (
                  <View key={d.label} style={{ maxWidth: 260 }}>
                    <Text style={{ fontSize: 10, letterSpacing: 1, textTransform: "uppercase", color: "#64748b", marginBottom: 2 }}>{d.label}</Text>
                    <Text style={{ fontSize: 13, color: "#dfe4ec" }}>{d.value}</Text>
                  </View>
                ))}
              </View>
            )}
            {delivery && (
              <View style={{ marginTop: 16 }}>
                <Text style={{ fontSize: 10, letterSpacing: 1, textTransform: "uppercase", color: "#64748b", marginBottom: 6 }}>Playback</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
                  {playbackReadout(delivery).map((c, i) => (
                    <View key={i} style={{ flexDirection: "row", alignItems: "baseline", gap: 5, paddingVertical: 4, paddingHorizontal: 9, borderRadius: 6, backgroundColor: c.accent ? hexA(accent, 0.13) : "rgba(148,163,184,0.14)" }}>
                      <Text style={{ fontSize: 12, fontWeight: c.accent ? "700" : "400", color: c.accent ? accent : "#dfe4ec" }}>{c.main}</Text>
                      {c.sub && <Text style={{ fontSize: 10, color: c.sub === "transcode" ? "#f0a92a" : "#64748b" }}>{c.sub}</Text>}
                    </View>
                  ))}
                </View>
              </View>
            )}
            {tunes.length > 0 && (
              <View style={{ marginTop: 16 }}>
                <Text style={{ fontSize: 10, letterSpacing: 1, textTransform: "uppercase", color: "#64748b", marginBottom: 6 }}>Channel changes</Text>
                {tunes.map((t, i) => (
                  <Text key={`${t.at}-${t.source}-${i}`} style={{ fontSize: 12, lineHeight: 18, color: t.ignored ? "#64748b" : "#c3c9d4" }}>
                    {describeTune(t, clock)}
                  </Text>
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}
