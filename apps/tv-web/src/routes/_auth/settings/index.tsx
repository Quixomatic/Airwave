import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeader, SettingRow, useSettingsPage } from "../../../features/settings/settings-ui";
import { getSubtitleRender, setSubtitleRender, type SubtitleRender } from "../../../lib/subtitle-pref";

/** /settings — General (the landing subpage). */
export const Route = createFileRoute("/_auth/settings/")({
  component: General,
});

function General() {
  const navigate = useNavigate();
  const [subRender, setSubRenderState] = useState<SubtitleRender>(getSubtitleRender);
  const rows = [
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
    { label: "Back to guide", sublabel: "Return to live TV", onClick: () => void navigate({ to: "/" }) },
  ];
  const { sel } = useSettingsPage(rows.length, (i) => rows[i]!.onClick());

  return (
    <div>
      <PageHeader title="General" subtitle="App-wide preferences." />
      {rows.map((r, i) => (
        <SettingRow key={r.label} label={r.label} sublabel={r.sublabel} focused={sel === i} onClick={r.onClick} />
      ))}
      <p style={{ marginTop: 20, fontSize: 15, color: "#64748b", maxWidth: 620 }}>
        Airwave — your media server as live TV channels. More general preferences will live here.
      </p>
    </div>
  );
}
