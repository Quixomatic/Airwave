import { MpvPlayerView, type MpvPlayerViewRef } from "@airwave/mpv-player";
import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { C } from "@/lib/theme";

/**
 * Phase 0 smoke screen: proves the stock-React-Native app links @airwave/mpv-player and plays a URL in a
 * phone-shaped 16:9 view. The real guide, player and onboarding arrive in later phases.
 */
export default function SmokeScreen() {
  const player = useRef<MpvPlayerViewRef>(null);
  const [url, setUrl] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState("Idle");

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" }}>
        <MpvPlayerView
          ref={player}
          style={{ flex: 1 }}
          source={source}
          paused={paused}
          onLoad={(e) => setStatus(`Loaded ${e.nativeEvent.width}×${e.nativeEvent.height}, ${Math.round(e.nativeEvent.duration)}s`)}
          onProgress={(e) => setStatus(`Playing ${e.nativeEvent.currentTime.toFixed(1)}s`)}
          onBuffering={(e) => e.nativeEvent.buffering && setStatus("Buffering…")}
          onError={(e) => setStatus(`Error: ${e.nativeEvent.message}`)}
        />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: C.fg, fontSize: 20, fontWeight: "700" }}>Airwave Mobile</Text>
        <Text style={{ color: C.mutedFg, fontSize: 13 }}>Phase 0 smoke test: mpv playback on stock React Native.</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder="Media URL (http://…)"
          placeholderTextColor={C.subtleFg}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={{ color: C.fg, backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 10, padding: 12 }}
        />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button
            label="Play"
            onPress={() => {
              const next = url.trim() || null;
              setPaused(false);
              if (next && next === source) void player.current?.reload(0);
              else setSource(next);
            }}
          />
          <Button label={paused ? "Resume" : "Pause"} onPress={() => setPaused((p) => !p)} />
          <Button label="Stop" onPress={() => { setSource(null); setStatus("Idle"); }} />
        </View>
        <Text style={{ color: C.fg, fontSize: 13 }}>{status}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 999, backgroundColor: C.navActive }}>
      <Text style={{ color: C.fg, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}
