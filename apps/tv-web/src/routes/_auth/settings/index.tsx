import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { PageHeader, SectionLabel, SettingRow, Toggle, useSettingsPage } from "../../../features/settings/settings-ui";
import {
  deviceLanguage,
  LANGUAGES,
  MAX_LANGUAGES,
  languageName,
  setPlaybackPrefs,
  SUBTITLE_MODE_HINT,
  SUBTITLE_MODE_LABEL,
  type SubtitleMode,
  toggleLanguage,
  usePlaybackPrefs,
} from "../../../lib/playback-prefs";
import { getSubtitleRender, setSubtitleRender, type SubtitleRender } from "../../../lib/subtitle-pref";
import {
  choiceLabel,
  getSubtitleStyle,
  nextChoice,
  setSubtitleStyle,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_SIZES,
  type SubtitleStyle,
} from "../../../lib/subtitle-style";

const STYLE_NOTE =
  "For subtitles this app shows itself (external subtitle files on a direct play); changes apply right away. Burned-in subtitles are part of the picture and can't be restyled.";

/** /settings — General (the landing subpage). */
export const Route = createFileRoute("/_auth/settings/")({
  component: General,
});

const MODES: SubtitleMode[] = ["off", "on", "forced-only", "auto"];

function General() {
  const navigate = useNavigate();
  const [subRender, setSubRenderState] = useState<SubtitleRender>(getSubtitleRender);
  const prefs = usePlaybackPrefs();
  // Which ranked language list the page is editing in place, if any.
  const [editingLangs, setEditingLangs] = useState<"subtitleLangs" | "audioLangs" | null>(null);

  const editedLangs = editingLangs ? prefs[editingLangs] : [];
  const langRows = [
    { label: "Done", sublabel: "Pick languages in order of preference; select one again to remove it.", onClick: () => setEditingLangs(null) },
    ...LANGUAGES.map(([code, name]) => {
      const rank = editedLangs.indexOf(code);
      return {
        label: rank >= 0 ? `${rank + 1}. ${name}` : name,
        sublabel: rank >= 0 ? "Select to remove" : editedLangs.length >= MAX_LANGUAGES ? `Up to ${MAX_LANGUAGES} languages; remove one first` : "Select to add",
        onClick: () => {
          const next = toggleLanguage(editedLangs, code);
          if (editingLangs === "audioLangs") setPlaybackPrefs({ audioLangs: next });
          else if (editingLangs) setPlaybackPrefs({ subtitleLangs: next });
        },
      };
    }),
  ];
  const [subStyle, setSubStyleState] = useState<SubtitleStyle>(getSubtitleStyle);
  const updateStyle = (patch: Partial<SubtitleStyle>) => {
    const next = { ...subStyle, ...patch };
    setSubtitleStyle(next);
    setSubStyleState(next);
  };
  const subtitleRows: Array<{ label: string; sublabel: string; onClick: () => void; right?: ReactNode }> = [
    {
      label: `Subtitles by default: ${SUBTITLE_MODE_LABEL[prefs.subtitleMode]}`,
      sublabel: `${SUBTITLE_MODE_HINT[prefs.subtitleMode]} Saved to your account. A subtitle you pick in the player wins for the rest of that channel.`,
      onClick: () => setPlaybackPrefs({ subtitleMode: MODES[(MODES.indexOf(prefs.subtitleMode) + 1) % MODES.length]! }),
    },
    {
      label: "Preferred subtitle languages",
      sublabel: prefs.subtitleLangs.length
        ? prefs.subtitleLangs.map(languageName).join(", ")
        : `This TV's language (${languageName(deviceLanguage())}). The first one a program has is used.`,
      onClick: () => setEditingLangs("subtitleLangs"),
    },
    {
      label: "Prefer SDH subtitles",
      sublabel: prefs.preferSdh
        ? "Subtitles for the deaf and hard of hearing are chosen when a program has them."
        : "Plain subtitles are chosen over SDH ones when a program has both.",
      onClick: () => setPlaybackPrefs({ preferSdh: !prefs.preferSdh }),
      right: <Toggle on={prefs.preferSdh} />,
    },
    {
      label: "Preferred audio languages",
      sublabel: prefs.audioLangs.length
        ? `${prefs.audioLangs.map(languageName).join(", ")}. Saved to your account. An audio track you pick in the player wins.`
        : "The program's default audio. Choose languages to play the first one a program has, never a commentary.",
      onClick: () => setEditingLangs("audioLangs"),
    },
    {
      label: subRender === "burn" ? "Subtitles: always burn in" : "Subtitles: automatic",
      sublabel:
        subRender === "burn"
          ? "Plex burns every subtitle into the video, which needs a transcode. Applies from the next subtitle pick or program. Select for automatic."
          : "External subtitle files are shown by this app when the program plays directly, with no transcode; others are burned in. Applies from the next subtitle pick or program. Select to always burn them in.",
      onClick: () => {
        const next: SubtitleRender = subRender === "burn" ? "auto" : "burn";
        setSubtitleRender(next);
        setSubRenderState(next);
      },
    },
    {
      label: `Subtitle size: ${choiceLabel(SUBTITLE_SIZES, subStyle.size)}`,
      sublabel: `Select for the next size. ${STYLE_NOTE}`,
      onClick: () => updateStyle({ size: nextChoice(SUBTITLE_SIZES, subStyle.size) }),
    },
    {
      label: `Subtitle background: ${choiceLabel(SUBTITLE_BACKGROUNDS, subStyle.background)}`,
      sublabel: `None, a dark outline around the letters, or a dark box behind the text. ${STYLE_NOTE}`,
      onClick: () => updateStyle({ background: nextChoice(SUBTITLE_BACKGROUNDS, subStyle.background) }),
    },
    { label: "Back to guide", sublabel: "Return to live TV", onClick: () => void navigate({ to: "/" }) },
  ];
  const rows = editingLangs ? langRows : subtitleRows;
  const { sel } = useSettingsPage(rows.length, (i) => rows[i]!.onClick());

  return (
    <div>
      <PageHeader title="General" subtitle="App-wide preferences." />
      {editingLangs ? (
        <>
          <SectionLabel>{editingLangs === "audioLangs" ? "Preferred audio languages" : "Preferred subtitle languages"}</SectionLabel>
          {langRows.map((r, i) => (
            <SettingRow key={r.label} label={r.label} sublabel={r.sublabel} focused={sel === i} onClick={r.onClick} />
          ))}
        </>
      ) : (
        <>
          {subtitleRows.map((r, i) => (
            <SettingRow key={r.label} label={r.label} sublabel={r.sublabel} focused={sel === i} onClick={r.onClick} right={r.right} />
          ))}
          <p style={{ marginTop: 20, fontSize: 15, color: "#64748b", maxWidth: 620 }}>
            Airwave — your media server as live TV channels. More general preferences will live here.
          </p>
        </>
      )}
    </div>
  );
}
