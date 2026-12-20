import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { usePlayer } from "@/features/watch/player-context";
import { useServerVersion } from "@/hooks/use-server-version";
import { api, type CapKind, type CapTokenState, type DeviceCapView } from "@/lib/api";
import { APP_VERSION } from "@/lib/app-info";
import { type AudioMode, setAudioMode, useAudioMode } from "@/lib/audio-pref";
import { setBackgroundPrefs, useBackgroundPrefs } from "@/lib/background-pref";
import { authClient } from "@/lib/auth-client";
import { clearServerUrl, getServerUrl, setToken } from "@/lib/auth";
import { setCellularQuality, useCellularQuality } from "@/lib/cellular-quality";
import { deviceId } from "@/lib/device";
import { deviceLanguage, LANGUAGES, languageName, MAX_LANGUAGES, setPlaybackPrefs, SUBTITLE_MODE_HINT, SUBTITLE_MODE_LABEL, type SubtitleMode, syncPlaybackPrefs, toggleLanguage, usePlaybackPrefs } from "@/lib/playback-prefs";
import { getNetwork, getNetworkOverride, type Network, probeConnection, setNetworkOverride } from "@/lib/plex-connection";
import { serverVersionValue } from "@/lib/server-version";
import { setSubtitleCarry, useSubtitleCarry } from "@/lib/subtitle-pref";
import { setSubtitleRender, useSubtitleRender } from "@/lib/subtitle-render-pref";
import { choiceLabel, getSubtitleStyle, nextChoice, setSubtitleStyle, SUBTITLE_BACKGROUNDS, SUBTITLE_COLORS, SUBTITLE_POSITIONS, SUBTITLE_SIZES, type SubtitleStyle, useSubtitleStyle } from "@/lib/subtitle-style";
import { C } from "@/lib/theme";

import { airwaveMedia } from "../modules/airwave-media";

/**
 * App settings, the sheet from the approved mockup, reached from the guide's cog. The content is tv-native's settings
 * (General, User, Server, Device, Audio, About) regrouped for a phone, using the same stores and endpoints, so a
 * change here behaves exactly as it does on the TV. Phone-only: the starting quality on cellular.
 */
type Page = "root" | "subtitleLangs" | "audioLangs" | "cellular" | "codecs";
const MODES: SubtitleMode[] = ["off", "on", "forced-only", "auto"];
const NETWORK_LABEL: Record<Network, string> = { local: "Local", remote: "Remote", relay: "Relay" };
const AUDIO_LABEL: Record<AudioMode, string> = { auto: "Multichannel", stereo: "Stereo" };

export default function Settings() {
  const router = useRouter();
  const [page, setPage] = useState<Page>("root");
  const title = page === "subtitleLangs" ? "Subtitle languages" : page === "audioLangs" ? "Audio languages" : page === "cellular" ? "Quality on cellular" : page === "codecs" ? "Codec overrides" : "Settings";
  useEffect(() => {
    void syncPlaybackPrefs();
  }, []);

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: C.card }}>
      <View style={{ alignSelf: "center", width: 38, height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.25)", marginTop: 8 }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 }}>
        {page !== "root" && (
          <Pressable onPress={() => setPage("root")} hitSlop={10} accessibilityLabel="Back">
            <ChevronLeft size={22} color="#dfe4ec" />
          </Pressable>
        )}
        <Text style={{ flex: 1, fontSize: 17, fontWeight: "700", color: C.fg }}>{title}</Text>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Close">
          <X size={20} color="#dfe4ec" />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 36 }}>
        {page === "root" ? <Root onPage={setPage} /> : page === "subtitleLangs" || page === "audioLangs" ? <Languages kind={page} /> : page === "cellular" ? <Cellular /> : <Codecs />}
      </ScrollView>
    </SafeAreaView>
  );
}

function Root({ onPage }: { onPage: (p: Page) => void }) {
  const router = useRouter();
  const player = usePlayer();
  const prefs = usePlaybackPrefs();
  const audioMode = useAudioMode();
  const carry = useSubtitleCarry();
  const subRender = useSubtitleRender();
  const cellular = useCellularQuality();
  const qualities = useQuery({ queryKey: ["qualities"], queryFn: () => api.qualities() });
  const serverVersion = useServerVersion();
  const { data: session } = authClient().useSession();
  const user = session?.user as { name?: string | null; email?: string } | undefined;

  const [network, setNetwork] = useState<Network | null>(getNetwork());
  const [override, setOverride] = useState<Network | null>(getNetworkOverride());
  const [checking, setChecking] = useState(false);
  const [arm, setArm] = useState<"signout" | "server" | null>(null);

  const recheck = () => {
    if (checking) return;
    setChecking(true);
    probeConnection()
      .then(() => setNetwork(getNetwork()))
      .finally(() => setChecking(false));
  };
  const cycleOverride = () => {
    const next: Network | null = override === null ? "remote" : override === "remote" ? "relay" : null;
    setNetworkOverride(next);
    setOverride(next);
    setNetwork(getNetwork());
  };
  // Stop playback (its cleanup goes out with this session) before the credentials go, then drop the guide from history
  // so Back from the sign-in screen can't return to it.
  const leave = async (changeServer: boolean) => {
    await player.stop();
    await setToken(null);
    if (changeServer) await clearServerUrl();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/");
  };
  const signOut = () => void leave(false);
  const changeServer = () => void leave(true);
  const cellularLabel = qualities.data?.qualities.find((q) => q.id === cellular)?.label ?? "Original";
  const style = useSubtitleStyle();
  const background = useBackgroundPrefs();
  const pipSupported = airwaveMedia.isPictureInPictureSupported();
  const styleRow = (label: string, value: string, press: () => void, sub?: string) => <Row key={label} label={label} sub={sub} value={value} onPress={press} />;
  const update = (patch: Partial<SubtitleStyle>) => setSubtitleStyle({ ...getSubtitleStyle(), ...patch });

  return (
    <>
      <Section title="Server">
        <Row label={getServerUrl() || "Not connected"} sub={`Airwave ${serverVersionValue(serverVersion)}`} />
        <Row label="Media connection" sub={checking ? "Checking…" : "How this phone reaches Plex. Tap to recheck."} value={network ? NETWORK_LABEL[network] : "—"} onPress={recheck} />
        <Row label="Force connection (testing)" sub={override ? "Forced. Tap to change." : "Off, following the automatic probe."} value={override ? NETWORK_LABEL[override] : "Auto"} onPress={cycleOverride} />
        <Row label={arm === "server" ? "Tap again to change server" : "Change server"} sub="Sign out and pick a different Airwave server" danger={arm === "server"} onPress={() => (arm === "server" ? changeServer() : setArm("server"))} />
      </Section>

      <Section title="Account">
        <Row label={user?.name || "Signed in"} sub={user?.email} />
        <Row label={arm === "signout" ? "Tap again to sign out" : "Sign out"} danger={arm === "signout"} onPress={() => (arm === "signout" ? signOut() : setArm("signout"))} />
      </Section>

      <Section title="Playback" note="Subtitle and audio languages are saved to your account, so they apply on every device you sign in to.">
        <Row label="Subtitles by default" sub={SUBTITLE_MODE_HINT[prefs.subtitleMode]} value={SUBTITLE_MODE_LABEL[prefs.subtitleMode]} onPress={() => setPlaybackPrefs({ subtitleMode: MODES[(MODES.indexOf(prefs.subtitleMode) + 1) % MODES.length]! })} />
        <Row label="Subtitle languages" sub={prefs.subtitleLangs.length ? prefs.subtitleLangs.map(languageName).join(", ") : `This phone's language (${languageName(deviceLanguage())})`} chevron onPress={() => onPage("subtitleLangs")} />
        <Row label="Prefer SDH subtitles" toggle={prefs.preferSdh} onPress={() => setPlaybackPrefs({ preferSdh: !prefs.preferSdh })} />
        <Row label="Audio languages" sub={prefs.audioLangs.length ? prefs.audioLangs.map(languageName).join(", ") : "The program's default audio"} chevron onPress={() => onPage("audioLangs")} />
        <Row label="Keep my subtitle choice between programs" toggle={carry} onPress={() => setSubtitleCarry(!carry)} />
        <Row label="Subtitle rendering" sub={subRender === "burn" ? "Your server burns every subtitle in (needs a transcode)." : "This phone draws subtitles itself when the program plays directly."} value={subRender === "burn" ? "Always burn in" : "Automatic"} onPress={() => setSubtitleRender(subRender === "burn" ? "auto" : "burn")} />
        <Row label="Audio output" sub="Stereo folds surround down to two channels." value={AUDIO_LABEL[audioMode]} onPress={() => setAudioMode(audioMode === "auto" ? "stereo" : "auto")} />
        <Row label="Quality on cellular" sub="The stream quality a channel starts at off Wi-Fi" value={cellularLabel} chevron onPress={() => onPage("cellular")} />
      </Section>

      <Section title="Leaving the app" note="With both off, a playing channel pauses when you leave the app.">
        {pipSupported && <Row label="Picture in picture" sub="Keep watching in a small window when you leave the app" toggle={background.pictureInPicture} onPress={() => setBackgroundPrefs({ pictureInPicture: !background.pictureInPicture })} />}
        <Row label="Background audio" sub="Keep listening with the app closed or the screen locked" toggle={background.backgroundAudio} onPress={() => setBackgroundPrefs({ backgroundAudio: !background.backgroundAudio })} />
      </Section>

      <Section title="Subtitle style" note="Changes apply right away. Burned-in subtitles are part of the picture and can't be restyled.">
        {styleRow("Size", choiceLabel(SUBTITLE_SIZES, style.size), () => update({ size: nextChoice(SUBTITLE_SIZES, getSubtitleStyle().size) }))}
        {styleRow("Text color", choiceLabel(SUBTITLE_COLORS, style.color), () => update({ color: nextChoice(SUBTITLE_COLORS, getSubtitleStyle().color) }))}
        {styleRow("Background", choiceLabel(SUBTITLE_BACKGROUNDS, style.background), () => update({ background: nextChoice(SUBTITLE_BACKGROUNDS, getSubtitleStyle().background) }))}
        {styleRow("Position", choiceLabel(SUBTITLE_POSITIONS, style.position), () => update({ position: nextChoice(SUBTITLE_POSITIONS, getSubtitleStyle().position) }))}
        <Row label="Use the file's ASS styling" toggle={style.assStyling} onPress={() => update({ assStyling: !getSubtitleStyle().assStyling })} />
      </Section>

      <Section title="This device">
        <Row label="Run the capability check" sub="Re-measure what this phone plays directly" chevron onPress={() => void player.stop().then(() => router.push("/diagnostic"))} />
        <Row label="Codec overrides" sub="Force a codec on or off for this phone" chevron onPress={() => onPage("codecs")} />
      </Section>

      <Section title="About">
        <Row label="Airwave Mobile" value={APP_VERSION} />
      </Section>
      <Text style={{ marginTop: 14, textAlign: "center", fontSize: 12, lineHeight: 18, color: C.subtleFg }}>Airwave is source-available. The server, admin and browser player are free to self-host.</Text>
    </>
  );
}

function Languages({ kind }: { kind: "subtitleLangs" | "audioLangs" }) {
  const prefs = usePlaybackPrefs();
  const langs = prefs[kind];
  return (
    <Section title="In order of preference" note="Tap to add; tap again to remove. The first one a program has is used.">
      {LANGUAGES.map(([code, name]) => {
        const rank = langs.indexOf(code);
        const full = rank < 0 && langs.length >= MAX_LANGUAGES;
        return (
          <Row
            key={code}
            label={rank >= 0 ? `${rank + 1}. ${name}` : name}
            sub={full ? `Up to ${MAX_LANGUAGES} languages; remove one first` : undefined}
            check={rank >= 0}
            onPress={() => {
              const next = toggleLanguage(langs, code);
              setPlaybackPrefs(kind === "audioLangs" ? { audioLangs: next } : { subtitleLangs: next });
            }}
          />
        );
      })}
    </Section>
  );
}

function Cellular() {
  const current = useCellularQuality();
  const { data } = useQuery({ queryKey: ["qualities"], queryFn: () => api.qualities() });
  return (
    <Section title="Off Wi-Fi" note="The same quality ladder as the TV apps. Anything below Original asks your server for a capped transcode. You can still change it per stream from the player's playback menu.">
      {(data?.qualities ?? [{ id: "original", label: "Original" }]).map((q) => (
        <Row key={q.id} label={q.label} check={q.id === current} onPress={() => setCellularQuality(q.id)} />
      ))}
    </Section>
  );
}

/** tv-native's Device page codec toggles: force a codec on or off for this phone (the override wins). */
function Codecs() {
  const dev = deviceId();
  const qc = useQueryClient();
  const key = ["deviceCaps", dev];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.deviceCaps(dev) });
  const GROUP: Record<CapKind, string> = { video: "Video codecs", audio: "Audio codecs", container: "Containers" };
  // The server rewrites the whole override map on each change, so this phone sends its changes one at a time, in order:
  // a Reset can't be undone by a toggle that was still in flight, and two toggles can't drop each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(fn, fn);
    queue.current = run.catch(() => {});
    return run;
  };
  const toggle = async (kind: CapKind, t: CapTokenState) => {
    const next = !t.effective;
    const value = next === (t.measured && !t.quirk) ? null : next;
    qc.setQueryData(key, (old: DeviceCapView | undefined) =>
      old ? { ...old, groups: old.groups.map((g) => (g.kind !== kind ? g : { ...g, tokens: g.tokens.map((x) => (x.token !== t.token ? x : { ...x, override: value, effective: value ?? (x.measured && !x.quirk) })) })) } : old,
    );
    try {
      await enqueue(() => api.setDeviceCap(dev, kind, t.token, value));
    } finally {
      void qc.invalidateQueries({ queryKey: key });
    }
  };
  const reset = async () => {
    try {
      await enqueue(() => api.resetDeviceCaps(dev));
    } finally {
      void qc.invalidateQueries({ queryKey: key });
    }
  };
  return (
    <>
      <Text style={{ marginTop: 6, fontSize: 13, lineHeight: 19, color: C.mutedFg }}>Overrides win over what the capability check measured. Forcing on something this phone can't decode may break playback.</Text>
      {data?.groups.map((g) => (
        <Section key={g.kind} title={GROUP[g.kind]}>
          {g.tokens.map((t) => (
            <Row key={t.token} label={t.token.toUpperCase()} sub={t.override !== null ? "Overridden" : t.quirk ? "Off by default on this platform" : t.measured ? "Measured: plays" : "Measured: doesn't play"} toggle={t.effective} onPress={() => void toggle(g.kind, t)} />
          ))}
        </Section>
      ))}
      {data?.hasOverrides && (
        <Section title="Reset">
          <Row label="Reset to the capability check" onPress={() => void reset()} />
        </Section>
      )}
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View>
      <Text style={{ fontSize: 11, letterSpacing: 1, textTransform: "uppercase", color: C.subtleFg, marginTop: 16, marginBottom: 6, marginLeft: 4 }}>{title}</Text>
      <View style={{ borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: C.border, backgroundColor: "#0f1626" }}>{children}</View>
      {note && <Text style={{ marginTop: 6, marginHorizontal: 4, fontSize: 12, lineHeight: 17, color: C.subtleFg }}>{note}</Text>}
    </View>
  );
}

function Row({ label, sub, value, chevron, toggle, check, danger, onPress }: { label: string; sub?: string; value?: string; chevron?: boolean; toggle?: boolean; check?: boolean; danger?: boolean; onPress?: () => void }) {
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 10 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 14, color: danger ? "#fb7185" : C.fg }}>{label}</Text>
        {sub ? <Text style={{ marginTop: 2, fontSize: 11.5, lineHeight: 16, color: C.mutedFg }}>{sub}</Text> : null}
      </View>
      {value != null && <Text style={{ fontSize: 13, color: C.mutedFg }}>{value}</Text>}
      {toggle != null && <Switch value={toggle} onValueChange={() => onPress?.()} trackColor={{ true: C.accent, false: "#243043" }} />}
      {check && <Check size={18} color={C.accent} />}
      {chevron && <ChevronRight size={16} color={C.subtleFg} />}
    </View>
  );
  const divider = { borderTopWidth: 1, borderTopColor: C.border };
  if (!onPress || toggle != null) return <View style={divider}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [divider, { opacity: pressed ? 0.7 : 1 }]}>
      {body}
    </Pressable>
  );
}
