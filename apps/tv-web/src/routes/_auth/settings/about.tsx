import { createFileRoute } from "@tanstack/react-router";

import { useServerVersion } from "../../../hooks/use-server-version";
import { APP_NAME, APP_VERSION } from "../../../lib/app-info";
import { Logo } from "../../../lib/logo";
import { serverVersionLine } from "../../../lib/server-version";
import { PageHeader, useSettingsPage } from "../../../features/settings/settings-ui";

/**
 * /settings/about — app identity + version, and nothing else. The server/connection rows that used
 * to live here moved to their own /settings/server page. This page has no focusable rows;
 * `useSettingsPage(0)` keeps ◄/Back wired to the category rail.
 */
export const Route = createFileRoute("/_auth/settings/about")({
  component: About,
});

function About() {
  useSettingsPage(0, () => {});
  const serverLine = serverVersionLine(useServerVersion());

  return (
    <div>
      <PageHeader title="About" />

      <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "36px 34px", borderRadius: 18, background: "rgba(148,163,184,0.06)", maxWidth: 640 }}>
        <Logo markWidth={72} wordmark />
        <div style={{ fontSize: 19, color: "#94a3b8" }}>Your media server, as live TV.</div>
        <div
          style={{
            marginTop: 12,
            alignSelf: "flex-start",
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: 0.5,
            padding: "6px 14px",
            borderRadius: 999,
            background: "rgba(74,159,224,0.16)",
            color: "#4a9fe0",
          }}
        >
          Version {APP_VERSION}
        </div>
        {serverLine && <div style={{ fontSize: 14, color: "#64748b" }}>{serverLine}</div>}
      </div>

      <p style={{ marginTop: 24, fontSize: 16, lineHeight: 1.6, color: "#94a3b8", maxWidth: 640 }}>
        {APP_NAME} turns your own media-server library into curated, always-on TV channels — a broadcast-style guide with live
        tune-in, DVR, and deterministic scheduling, playing straight from your server.
      </p>

      <p style={{ marginTop: 20, fontSize: 15, color: "#64748b", maxWidth: 640 }}>
        Looking for the connected server, the Plex connection, or how to sign out? Those live under <strong style={{ color: "#94a3b8" }}>Server</strong> and{" "}
        <strong style={{ color: "#94a3b8" }}>User</strong>.
      </p>
    </div>
  );
}
