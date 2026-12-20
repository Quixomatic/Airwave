import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PlayerProvider } from "@/features/watch/player-context";
import { hydrateAudioMode } from "@/lib/audio-pref";
import { hydrateCellularQuality } from "@/lib/cellular-quality";
import { hydrateBackgroundPrefs } from "@/lib/background-pref";
import { Button } from "@/components/button";
import { getToken, hasServerUrl, loadSession, onSessionChange } from "@/lib/auth";
import { loadDevice } from "@/lib/device";
import { hydratePlaybackPrefs } from "@/lib/playback-prefs";
import { hydrateNetwork, probeConnection } from "@/lib/plex-connection";
import { hydrateSubtitleCarry } from "@/lib/subtitle-pref";
import { hydrateSubtitleRender } from "@/lib/subtitle-render-pref";
import { hydrateSubtitleStyle } from "@/lib/subtitle-style";
import { C } from "@/lib/theme";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

/**
 * Root layout, matching tv-native's boot: hydrate the session, device and playback prefs from storage before the
 * first screen renders (the entry gate reads the session synchronously), then refresh which Plex connection this
 * phone can reach. The persistent player lives here, above the routes.
 */
export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [bootFailed, setBootFailed] = useState(false);
  const [bootKey, setBootKey] = useState(0);

  useEffect(() => {
    // Preferences fall back to their defaults if a read fails; the session and device id are required before routing.
    const optional = [hydrateNetwork, hydrateAudioMode, hydrateSubtitleCarry, hydrateSubtitleRender, hydratePlaybackPrefs, hydrateSubtitleStyle, hydrateCellularQuality, hydrateBackgroundPrefs].map((h) => h().catch(() => {}));
    let cancelled = false;
    Promise.all([loadSession(), loadDevice(), ...optional])
      .then(() => {
        if (cancelled) return;
        setReady(true);
        if (hasServerUrl() && getToken()) void probeConnection();
      })
      .catch(() => {
        if (!cancelled) setBootFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bootKey]);

  // Cached guide/timeline data belongs to one server and viewer: reset it (active queries refetch) when either changes.
  useEffect(() => onSessionChange(() => void queryClient.resetQueries()), []);

  if (bootFailed)
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, padding: 24, gap: 16, justifyContent: "center" }}>
        <Text style={{ color: C.fg, fontSize: 17, textAlign: "center" }}>Airwave couldn't read its saved settings on this phone.</Text>
        <Button
          label="Try again"
          onPress={() => {
            setBootFailed(false);
            setBootKey((k) => k + 1);
          }}
        />
      </View>
    );
  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="light" />
        <PlayerProvider>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: "fade" }}>
            {/* Settings opens as a sheet over the guide, as in the approved mockup. */}
            <Stack.Screen name="settings" options={{ presentation: "formSheet", animation: "slide_from_bottom", contentStyle: { backgroundColor: C.card } }} />
          </Stack>
        </PlayerProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
