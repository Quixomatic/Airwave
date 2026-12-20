import { ActivityIndicator, Pressable, Text, type StyleProp, type ViewStyle } from "react-native";

import { C } from "@/lib/theme";

/** The app's two button looks: a filled accent button and an outlined secondary one. */
export function Button({ label, onPress, variant = "primary", busy = false, disabled = false, style }: { label: string; onPress: () => void; variant?: "primary" | "secondary"; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const primary = variant === "primary";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        {
          minHeight: 50,
          borderRadius: 14,
          paddingHorizontal: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: primary ? C.accent : "transparent",
          borderWidth: primary ? 0 : 1,
          borderColor: "rgba(148,163,184,0.25)",
          opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={primary ? "#04060c" : C.fg} /> : <Text style={{ fontSize: 16, fontWeight: "700", color: primary ? "#04060c" : C.fg }}>{label}</Text>}
    </Pressable>
  );
}
