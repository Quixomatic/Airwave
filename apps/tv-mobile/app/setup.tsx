import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Logo } from "@/components/logo";
import { checkHealth } from "@/lib/api";
import { normalizeServerUrl, setServerUrl } from "@/lib/auth";
import { scanForServers } from "@/lib/server-scan";
import { C } from "@/lib/theme";

/**
 * Onboarding, mirroring tv-native's setup screen: type the server address (validated against /api/health) or scan
 * this network for one, then continue to sign-in. Same flow and copy, laid out for a phone.
 */
export default function Setup() {
  const router = useRouter();
  // Empty, not "http://", so normalizeServerUrl picks the scheme by host (a domain gets https, a LAN IP http).
  const [url, setUrl] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [progress, setProgress] = useState(0);
  const [found, setFound] = useState<string[]>([]);

  const save = async (target: string) => {
    try {
      await setServerUrl(target);
    } catch {
      setChecking(false);
      setError("Couldn't save that address on this device — try again.");
      return;
    }
    router.replace("/login");
  };

  const connect = async () => {
    const target = normalizeServerUrl(url);
    if (!target) {
      setError("Enter your server's address.");
      return;
    }
    setChecking(true);
    setError(null);
    if (await checkHealth(target)) await save(target);
    else {
      setChecking(false);
      setError("Couldn't reach that address — check it, and that the server is running.");
    }
  };

  const runScan = async () => {
    setScanning(true);
    setScanned(false);
    setFound([]);
    setProgress(0);
    setError(null);
    setFound(await scanForServers(setProgress));
    setScanning(false);
    setScanned(true);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: "center" }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: "center", marginBottom: 28 }}>
            <Logo width={84} wordmark />
            <Text style={{ marginTop: 20, fontSize: 26, fontWeight: "800", letterSpacing: -0.4, color: C.fg }}>Connect to your server</Text>
            <Text style={{ marginTop: 8, textAlign: "center", fontSize: 15, lineHeight: 22, color: C.mutedFg }}>
              Scan your network, or enter the address of your Airwave server — a local IP like <Text style={{ color: "#c3c9d4", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}>192.168.1.50:3000</Text>, or a domain.
            </Text>
          </View>

          <TextInput
            value={url}
            onChangeText={setUrl}
            onSubmitEditing={() => void connect()}
            placeholder="your-server.com or 192.168.1.50:3000"
            placeholderTextColor={C.subtleFg}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            editable={!checking}
            keyboardType="url"
            returnKeyType="go"
            style={{ borderRadius: 14, backgroundColor: C.card, paddingHorizontal: 16, paddingVertical: 14, fontSize: 17, color: C.fg, borderWidth: 1, borderColor: error ? "#f87171" : "rgba(148,163,184,0.25)" }}
          />
          <Button label={checking ? "Connecting…" : "Connect"} onPress={() => void connect()} busy={checking} style={{ marginTop: 12 }} />
          <View style={{ minHeight: 24, marginTop: 8, alignItems: "center" }}>{error && <Text style={{ color: "#f87171", fontSize: 14, textAlign: "center" }}>{error}</Text>}</View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 12 }}>
            <View style={{ height: 1, flex: 1, backgroundColor: "rgba(255,255,255,0.1)" }} />
            <Text style={{ fontSize: 12, color: C.subtleFg }}>OR</Text>
            <View style={{ height: 1, flex: 1, backgroundColor: "rgba(255,255,255,0.1)" }} />
          </View>

          {scanning ? (
            <View>
              <View style={{ height: 6, borderRadius: 999, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.15)" }}>
                <View style={{ height: "100%", borderRadius: 999, backgroundColor: C.accent, width: `${Math.round(progress * 100)}%` }} />
              </View>
              <Text style={{ marginTop: 8, textAlign: "center", color: C.mutedFg }}>Scanning your network… {Math.round(progress * 100)}%</Text>
            </View>
          ) : scanned ? (
            <View style={{ gap: 10 }}>
              {found.length > 0 ? (
                <>
                  <Text style={{ textAlign: "center", fontSize: 13, color: C.mutedFg }}>Found on your network</Text>
                  {found.map((s) => (
                    <Pressable key={s} onPress={() => void save(s)} style={({ pressed }) => ({ alignItems: "center", borderRadius: 12, backgroundColor: C.card, paddingVertical: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.2)", opacity: pressed ? 0.7 : 1 })}>
                      <Text style={{ fontSize: 16, color: C.fg, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}>{s}</Text>
                    </Pressable>
                  ))}
                </>
              ) : (
                <Text style={{ textAlign: "center", color: C.mutedFg }}>No servers found automatically — enter the address above.</Text>
              )}
              <Button label="Scan again" variant="secondary" onPress={() => void runScan()} />
            </View>
          ) : (
            <Button label="Scan for servers on my network" variant="secondary" onPress={() => void runScan()} />
          )}
          {checking && <ActivityIndicator style={{ marginTop: 20 }} color={C.accent} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
