import { Text, View } from "react-native";

import { scaled } from "@/features/guide/layout";
import { PageHeader, Pill, SectionLabel, SettingRow, Toggle, useSettingsPage } from "@/features/settings/settings-ui";
import { setRemotePrefs, type SwipeSensitivity, useRemotePrefs } from "@/lib/remote-prefs";

/**
 * /settings/remote (Apple TV only) — how the Siri Remote's touch surface behaves. Clicking the clickpad edges always moves; these
 * settings turn swiping on and tune it. A per-device pref (see `lib/remote-prefs.ts`), applied at once.
 */
const SENSITIVITY: { value: SwipeSensitivity; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export default function RemoteSettings() {
  const prefs = useRemotePrefs();
  const nextSensitivity = () => {
    const i = SENSITIVITY.findIndex((s) => s.value === prefs.sensitivity);
    setRemotePrefs({ sensitivity: SENSITIVITY[(i + 1) % SENSITIVITY.length]!.value });
  };
  const rows = [
    { label: "Touchpad swipes", sublabel: "Swipe on the touch surface to move around. Clicking the edges always works.", onPress: () => setRemotePrefs({ swipes: !prefs.swipes }), right: <Toggle on={prefs.swipes} /> },
    {
      label: "Swipe sensitivity",
      sublabel: "How far you swipe for each step. High moves with less travel.",
      onPress: nextSensitivity,
      right: <Pill tone="accent">{SENSITIVITY.find((s) => s.value === prefs.sensitivity)!.label}</Pill>,
    },
    { label: "Swipe momentum", sublabel: "A fast swipe keeps going for a few steps in long lists, like the guide and channel surf.", onPress: () => setRemotePrefs({ momentum: !prefs.momentum }), right: <Toggle on={prefs.momentum} /> },
  ];
  const { sel } = useSettingsPage(rows.length, (i) => rows[i]!.onPress());

  return (
    <View>
      <PageHeader title="Remote" subtitle="How the Siri Remote's touch surface works in Airwave." />
      <SectionLabel>Touch surface</SectionLabel>
      {rows.map((r, i) => (
        <View key={r.label} style={{ opacity: i > 0 && !prefs.swipes ? 0.5 : 1 }}>
          <SettingRow label={r.label} sublabel={r.sublabel} focused={sel === i} onPress={r.onPress} right={r.right} />
        </View>
      ))}
      <Text style={scaled({ marginTop: 22, fontSize: 14, lineHeight: 21, color: "#64748b", maxWidth: 640 })}>
        A swipe moves within the list you're in. To move into the sidebar, the mini player or another row of controls, swipe again or
        click the edge.
      </Text>
    </View>
  );
}
