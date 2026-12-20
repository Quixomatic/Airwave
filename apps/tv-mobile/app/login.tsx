import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Logo } from "@/components/logo";
import { ApiError, plexLink } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { clearServerUrl, getServerUrl, setToken } from "@/lib/auth";
import { probeConnection } from "@/lib/plex-connection";
import { C } from "@/lib/theme";

/**
 * Sign-in, mirroring tv-native's login screen: the Plex device link (/api/tv/auth/plex/*) or the Airwave device
 * code (better-auth device authorization), each showing the code and a QR code, and "Change server". On a phone the
 * verification link is also tappable, since the person may sign in on this same device.
 */
type Pending = { heading: string; instruction: string; url: string; code: string; qrValue: string };

export default function Login() {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Each sign-in attempt owns an id; Back, a new attempt or leaving the screen retires it, so a poll response that
  // lands afterwards can't commit a token or navigate. `committing` holds off cancellation while one is saved.
  const attemptRef = useRef(0);
  const committingRef = useRef(false);

  const stopPolling = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  };
  const beginAttempt = () => {
    stopPolling();
    return { id: ++attemptRef.current, server: getServerUrl() };
  };
  const isCurrent = (a: { id: number; server: string }) => a.id === attemptRef.current && a.server === getServerUrl();
  const reset = (msg: string | null) => {
    if (committingRef.current) return;
    attemptRef.current++;
    stopPolling();
    setPending(null);
    setError(msg);
  };
  useEffect(
    () => () => {
      attemptRef.current++;
      stopPolling();
    },
    [],
  );

  const signedIn = useCallback(
    async (attempt: { id: number; server: string }, token: string) => {
      if (!isCurrent(attempt) || committingRef.current) return;
      committingRef.current = true;
      stopPolling();
      try {
        await setToken(token);
      } catch {
        committingRef.current = false;
        attemptRef.current++;
        setPending(null);
        setError("Couldn't save your sign-in on this device — try again.");
        return;
      }
      void probeConnection(); // pick the reachable Plex connection for this network
      router.replace("/");
    },
    [router],
  );

  const startPlex = useCallback(async () => {
    setError(null);
    const attempt = beginAttempt();
    try {
      const started = await plexLink.start();
      if (!isCurrent(attempt)) return;
      setPending({ heading: "Log in with Plex", instruction: "Go to this address and enter the code, or scan:", url: started.verificationUrl, code: started.code, qrValue: started.verificationUrl });
      pollRef.current = setInterval(async () => {
        try {
          const res = await plexLink.poll(started.pinId);
          if (!isCurrent(attempt)) return;
          if (res.status === "ok") await signedIn(attempt, res.token);
          else if (res.status === "expired") reset("That code expired — try again.");
          else if (res.status === "unregistered") reset(`No Airwave account for ${res.email}. Ask an admin to import you.`);
        } catch {
          /* transient — keep polling */
        }
      }, 2000);
    } catch (err) {
      if (!isCurrent(attempt)) return;
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    }
  }, [signedIn]);

  const startDevice = useCallback(async () => {
    setError(null);
    const attempt = beginAttempt();
    const { data, error: codeErr } = await authClient().device.code({ client_id: "channelguide-tv" });
    if (!isCurrent(attempt)) return;
    if (codeErr || !data) {
      setError(codeErr?.error_description ?? "Could not start device login.");
      return;
    }
    const url = data.verification_uri_complete ?? data.verification_uri;
    setPending({ heading: "Log in with a code", instruction: "Go to this address and enter the code, or scan:", url, code: data.user_code, qrValue: url });
    pollRef.current = setInterval(async () => {
      const { data: tok, error: tokErr } = await authClient().device.token({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: data.device_code,
        client_id: "channelguide-tv",
      });
      if (!isCurrent(attempt)) return;
      if (tok?.access_token) await signedIn(attempt, tok.access_token);
      else if (tokErr?.error === "expired_token" || tokErr?.error === "access_denied") reset("That code expired or was denied — try again.");
    }, (data.interval ?? 5) * 1000);
  }, [signedIn]);

  const changeServer = useCallback(() => {
    if (committingRef.current) return;
    attemptRef.current++;
    stopPolling();
    void clearServerUrl().then(() => router.replace("/"));
  }, [router]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: "center", gap: 28 }}>
        <View style={{ alignItems: "center" }}>
          <Logo width={84} wordmark />
          <Text style={{ marginTop: 8, color: C.mutedFg, fontSize: 15 }}>Sign in to start watching.</Text>
        </View>

        {pending ? (
          <View style={{ alignItems: "center", gap: 16, padding: 20, borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "rgba(11,17,32,0.6)" }}>
            <Text style={{ fontSize: 20, fontWeight: "600", color: C.fg }}>{pending.heading}</Text>
            <Text style={{ fontSize: 15, lineHeight: 22, color: C.mutedFg, textAlign: "center" }}>{pending.instruction}</Text>
            <Pressable onPress={() => void Linking.openURL(pending.url)}>
              <Text style={{ fontSize: 16, color: C.accent, textDecorationLine: "underline" }}>{pending.url.replace(/^https?:\/\//, "")}</Text>
            </Pressable>
            <Text style={{ fontSize: 34, fontWeight: "700", letterSpacing: 6, color: C.fg, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}>{pending.code}</Text>
            <View style={{ backgroundColor: "#fff", padding: 10, borderRadius: 12 }}>
              <QRCode value={pending.qrValue} size={160} />
            </View>
            <Button label="← Back" variant="secondary" onPress={() => reset(null)} style={{ alignSelf: "stretch" }} />
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            <Pressable onPress={() => void startPlex()} style={({ pressed }) => ({ minHeight: 54, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#f59e0b", opacity: pressed ? 0.8 : 1 })}>
              <Text style={{ fontSize: 17, fontWeight: "600", color: "#000" }}>Log in with Plex</Text>
            </Pressable>
            <Button label="Log in with a code" variant="secondary" onPress={() => void startDevice()} />
            <Pressable onPress={changeServer} style={{ alignSelf: "center", paddingVertical: 8, paddingHorizontal: 16 }}>
              <Text style={{ fontSize: 14, color: C.subtleFg }}>Change server</Text>
            </Pressable>
          </View>
        )}

        {error && <Text style={{ color: "#f87171", textAlign: "center" }}>{error}</Text>}
        <Text style={{ fontSize: 12, color: C.subtleFg, textAlign: "center" }}>Server: {getServerUrl() || "not set"}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}
