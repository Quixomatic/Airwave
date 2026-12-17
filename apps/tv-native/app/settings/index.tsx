import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { scaled } from "@/features/guide/layout";
import { PageHeader, Pill, SectionLabel, SettingRow, useSettingsPage } from "@/features/settings/settings-ui";
import {
  deviceLanguage,
  LANGUAGES,
  MAX_LANGUAGES,
  languageName,
  setPlaybackPrefs,
  SUBTITLE_MODE_HINT,
  SUBTITLE_MODE_LABEL,
  type SubtitleMode,
  syncPlaybackPrefs,
  toggleLanguage,
  usePlaybackPrefs,
} from "@/lib/playback-prefs";

const MODES: SubtitleMode[] = ["off", "on", "forced-only", "auto"];

/** /settings — General (the landing subpage), ported from tv-web: subtitle language preferences and the way back. */
export default function General() {
  const router = useRouter();
  const prefs = usePlaybackPrefs();
  const [editingLangs, setEditingLangs] = useState(false);
  // Pick up a change made on another device (the launch sync only runs when already signed in).
  useEffect(() => {
    void syncPlaybackPrefs();
  }, []);

  const langRows = [
    { label: "Done", sublabel: "Pick languages in order of preference; select one again to remove it.", onPress: () => setEditingLangs(false) },
    ...LANGUAGES.map(([code, name]) => {
      const rank = prefs.subtitleLangs.indexOf(code);
      return {
        label: rank >= 0 ? `${rank + 1}. ${name}` : name,
        sublabel: rank >= 0 ? "Select to remove" : prefs.subtitleLangs.length >= MAX_LANGUAGES ? `Up to ${MAX_LANGUAGES} languages; remove one first` : "Select to add",
        onPress: () => setPlaybackPrefs({ subtitleLangs: toggleLanguage(prefs.subtitleLangs, code) }),
      };
    }),
  ];
  const generalRows = [
    {
      label: "Subtitles by default",
      sublabel: `${SUBTITLE_MODE_HINT[prefs.subtitleMode]} A subtitle you pick in the player wins for the rest of that channel.`,
      onPress: () => setPlaybackPrefs({ subtitleMode: MODES[(MODES.indexOf(prefs.subtitleMode) + 1) % MODES.length]! }),
      right: <Pill tone={prefs.subtitleMode === "off" ? "muted" : "accent"}>{SUBTITLE_MODE_LABEL[prefs.subtitleMode]}</Pill>,
    },
    {
      label: "Preferred subtitle languages",
      sublabel: prefs.subtitleLangs.length
        ? prefs.subtitleLangs.map(languageName).join(", ")
        : `This device's language (${languageName(deviceLanguage())}). The first one a program has is used.`,
      onPress: () => setEditingLangs(true),
      right: undefined,
    },
    {
      label: "Prefer SDH subtitles",
      sublabel: prefs.preferSdh
        ? "Subtitles for the deaf and hard of hearing are chosen when a program has them."
        : "Plain subtitles are chosen over SDH ones when a program has both.",
      onPress: () => setPlaybackPrefs({ preferSdh: !prefs.preferSdh }),
      right: <Pill tone={prefs.preferSdh ? "accent" : "muted"}>{prefs.preferSdh ? "On" : "Off"}</Pill>,
    },
    { label: "Back to guide", sublabel: "Return to live TV", onPress: () => router.replace("/guide"), right: undefined },
  ];
  const rows = editingLangs ? langRows : generalRows;
  const { sel } = useSettingsPage(rows.length, (i) => rows[i]!.onPress());

  return (
    <View>
      <PageHeader title="General" subtitle="App-wide preferences." />
      {editingLangs ? (
        <>
          <SectionLabel>Preferred subtitle languages</SectionLabel>
          {langRows.map((r, i) => (
            <SettingRow key={r.label} label={r.label} sublabel={r.sublabel} focused={sel === i} onPress={r.onPress} />
          ))}
        </>
      ) : (
        <>
          <SectionLabel>Subtitles</SectionLabel>
          <Text style={scaled({ fontSize: 14, color: "#64748b", marginBottom: 14, maxWidth: 640 })}>
            Saved to your account, so they apply on every device you sign in to. Changes apply from the next program.
          </Text>
          {generalRows.map((r, i) => (
            <SettingRow key={r.label} label={r.label} sublabel={r.sublabel} focused={sel === i} onPress={r.onPress} right={r.right} />
          ))}
          <Text style={{ marginTop: 20, fontSize: 15, color: "#64748b" }}>
            Airwave — your media server as live TV channels. More general preferences will live here.
          </Text>
        </>
      )}
    </View>
  );
}
