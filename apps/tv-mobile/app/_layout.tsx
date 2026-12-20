import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PlayerProvider } from "@/features/watch/player-context";
import { hydrateAudioMode } from "@/lib/audio-pref";
import { getToken, hasServerUrl, loadSession } from "@/lib/auth";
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

  useEffect(() => {
    void Promise.all([loadSession(), loadDevice(), hydrateNetwork(), hydrateAudioMode(), hydrateSubtitleCarry(), hydrateSubtitleRender(), hydratePlaybackPrefs(), hydrateSubtitleStyle()]).finally(() => {
      setReady(true);
      if (hasServerUrl() && getToken()) void probeConnection();
    });
  }, []);

  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="light" />
        <PlayerProvider>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: "fade" }} />
        </PlayerProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
