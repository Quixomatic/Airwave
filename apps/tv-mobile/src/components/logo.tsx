import { Image, Text, View } from "react-native";

import { APP_NAME } from "@/lib/app-info";

/** The Airwave mark (cloud + wave), optionally with the wordmark. Same artwork as tv-native's Logo. */
export function Logo({ width = 96, wordmark = false }: { width?: number; wordmark?: boolean }) {
  const mark = <Image source={require("../../assets/logo.png")} resizeMode="contain" style={{ width, height: Math.round((width * 517) / 715) }} />;
  if (!wordmark) return mark;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      {mark}
      <Text style={{ fontSize: Math.round(width * 0.42), fontWeight: "700", letterSpacing: -0.5, color: "#fff" }}>{APP_NAME}</Text>
    </View>
  );
}
