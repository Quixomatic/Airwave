import { MpvPlayerView } from "@airwave/mpv-player";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { type Auto, audioVerdict, runOne, skipDecode, type TestCtx, upsert } from "@/features/diagnostic/run-caps";
import { api, type CapTest } from "@/lib/api";
import { gatherDeviceReport, markCapsDone } from "@/lib/device";
import { C } from "@/lib/theme";

/**
 * The capability check (tv-native's Diagnostic flow on a phone): report the device, play each clip of the server's
 * matrix through mpv, record the results, then continue. Runs once per server; Settings can run it again.
 */
type Upload = { test: CapTest; r: Auto; audioOk?: boolean };

export default function Diagnostic() {
  const router = useRouter();
  const [source, setSource] = useState<string | null>(null);
  const ctxRef = useRef<TestCtx | null>(null);
  const [tests, setTests] = useState<CapTest[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [rows, setRows] = useState<Record<string, Auto>>({});
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  // Results the server hasn't acknowledged yet; "Try again" resends just these. The check is only marked done
  // once the server has them all (or the viewer deliberately skips).
  const unsavedRef = useRef<Upload[]>([]);

  useEffect(() => {
    if (loadKey === 0) void api.reportDevice(gatherDeviceReport()).catch(() => {});
    api
      .capsManifest()
      .then((r) => setTests(r.tests))
      .catch(() => setError("Could not load the diagnostic matrix (is the server running?)"));
  }, [loadKey]);

  const upload = async (items: Upload[]) => {
    setError(null);
    setSaving(true);
    const res = await Promise.allSettled(items.map((u) => upsert(u.test, u.r, u.audioOk)));
    unsavedRef.current = items.filter((_, i) => res[i]!.status === "rejected");
    setSaving(false);
    if (unsavedRef.current.length) {
      setError("Couldn't save the results to the server.");
      return;
    }
    await markCapsDone();
    setDone(true);
  };

  const retry = () => {
    if (unsavedRef.current.length) void upload(unsavedRef.current);
    else {
      setError(null);
      setLoadKey((k) => k + 1);
    }
  };

  useEffect(() => {
    if (!tests) return;
    let cancelled = false;
    (async () => {
      const results: Record<string, Auto> = {};
      for (let i = 0; i < tests.length; i++) {
        if (cancelled) return;
        setIdx(i);
        const test = tests[i]!;
        let auto: Auto;
        if (skipDecode(test)) {
          auto = { decoded: false, decodedWidth: 0, decodedHeight: 0, hasTrackApi: true, audioTrackPresent: false, error: `${test.video} software-decode unsafe on Apple — transcoded (not measured)` };
        } else {
          auto = await runOne(test, ctxRef, setSource);
          // Apple: a fresh mpv per clip (reusing one stacks VideoToolbox sessions → OOM). Android: keep one instance
          // and reload in place (destroying per clip leaks MediaCodec surfaces). Same rule as tv-native.
          if (Platform.OS === "ios") {
            setSource(null);
            await new Promise((r) => setTimeout(r, 400));
          }
        }
        if (cancelled) return;
        results[test.id] = auto;
        setRows((r) => ({ ...r, [test.id]: auto }));
      }
      if (cancelled) return;
      setSource(null);
      const anyTrackPresent = Object.values(results).some((r) => r.audioTrackPresent);
      const items: Upload[] = [];
      for (const test of tests) {
        const r = results[test.id];
        if (!r) continue;
        const audioOk = audioVerdict(r, anyTrackPresent);
        if (audioOk !== undefined) r.audioOk = audioOk;
        items.push({ test, r, audioOk });
      }
      await upload(items);
    })();
    return () => {
      cancelled = true;
    };
  }, [tests]);

  // Await the done flag: the entry gate reads it synchronously, and navigating first would send it straight back here.
  const finish = async () => {
    await markCapsDone();
    setSource(null);
    router.replace("/");
  };

  const total = tests?.length ?? 0;
  const pass = Object.values(rows).filter((r) => r.decoded).length;
  const cur = tests?.[idx];
  const chips = cur ? [cur.container, cur.video, cur.audio, cur.feature, cur.subtitle].filter((x): x is string => !!x && x !== "none") : [];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flex: 1, padding: 24, gap: 20, justifyContent: "center" }}>
        <View>
          <Text style={{ fontSize: 26, fontWeight: "800", letterSpacing: -0.4, color: C.fg }}>{done ? "All set" : "Checking this phone"}</Text>
          <Text style={{ marginTop: 6, fontSize: 15, lineHeight: 22, color: C.mutedFg }}>
            {done ? `${pass} of ${total} test clips play directly on this phone. The server uses this to pick direct play or a transcode.` : "Airwave plays a set of short test clips so the server knows what this phone can play directly. This runs once per server."}
          </Text>
        </View>

        <View style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 14, overflow: "hidden", backgroundColor: "#000" }}>
          {source != null && (
            <MpvPlayerView source={source} muted contentFit="contain" style={{ flex: 1 }} onLoad={(e) => ctxRef.current?.onLoad(e.nativeEvent)} onError={(e) => ctxRef.current?.onError(e.nativeEvent.message)} />
          )}
          {!done && !error && <ActivityIndicator style={{ position: "absolute", right: 12, bottom: 12 }} color={C.accent} />}
        </View>

        {error ? (
          <Text style={{ color: "#f87171", fontSize: 15, textAlign: "center" }}>{error}</Text>
        ) : (
          <View style={{ gap: 8 }}>
            <View style={{ height: 6, borderRadius: 999, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.15)" }}>
              <View style={{ height: "100%", borderRadius: 999, backgroundColor: C.accent, width: `${total ? ((done ? total : idx) / total) * 100 : 0}%` }} />
            </View>
            <Text style={{ color: C.mutedFg, fontSize: 13 }}>{total ? (done ? `${total} of ${total}` : `${idx + 1} of ${total}`) : "Loading the test list…"}</Text>
            {!done && cur && <Text style={{ color: "#c3c9d4", fontSize: 13 }}>{chips.join(" · ").toUpperCase()}</Text>}
          </View>
        )}

        {error && <Button label="Try again" onPress={retry} />}
        <Button label={done ? "Continue" : "Skip for now"} variant={done ? "primary" : "secondary"} busy={saving} onPress={() => void finish()} />
      </View>
    </SafeAreaView>
  );
}
