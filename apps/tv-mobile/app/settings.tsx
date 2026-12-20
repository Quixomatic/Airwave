import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { usePlayer } from "@/features/watch/player-context";
import { clearServerUrl, getServerUrl, setToken } from "@/lib/auth";
import { APP_VERSION } from "@/lib/app-info";
import { C } from "@/lib/theme";

/** App settings, reached from the guide's cog. Phase 4 turns this into the full settings sheet from the mockup. */
export default function Settings() {
  const router = useRouter();
  const player = usePlayer();
  // Stop playback (its cleanup goes out with this session) before the credentials go, then drop the guide from history
  // so Back from the sign-in screen can't return to it.
  const leave = async (changeServer: boolean) => {
    await player.stop();
    await setToken(null);
    if (changeServer) await clearServerUrl();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/");
  };
  const row = (label: string, onPress: () => void, sub?: string) => (
    <Pressable onPress={onPress} style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: C.border, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ fontSize: 15, color: C.fg }}>{label}</Text>
      {sub && <Text style={{ marginTop: 2, fontSize: 12, color: C.mutedFg }}>{sub}</Text>}
    </Pressable>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 12 }}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back">
          <ChevronLeft size={24} color={C.fg} />
        </Pressable>
        <Text style={{ fontSize: 18, fontWeight: "700", color: C.fg }}>Settings</Text>
      </View>
      <View style={{ marginTop: 8 }}>
        {row("Run the capability check", () => void player.stop().then(() => router.push("/diagnostic")), "Re-measure what this phone plays directly")}
        {row("Change server", () => void leave(true), getServerUrl())}
        {row("Sign out", () => void leave(false))}
      </View>
      <Text style={{ marginTop: 24, textAlign: "center", fontSize: 12, color: C.subtleFg }}>Airwave Mobile {APP_VERSION}</Text>
    </SafeAreaView>
  );
}
