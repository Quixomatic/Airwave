import { Badge } from "@airwave/ui/components/badge";
import { Button } from "@airwave/ui/components/button";
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { Input } from "@airwave/ui/components/input";
import { REPO_SLUG } from "@shared/targets";
import type { CredentialStatus } from "@shared/types";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout";
import { Switch } from "@airwave/ui/components/switch";

import { useGitHubToken, useSettings } from "@/hooks/queries";
import { useNotifyPreference } from "@/hooks/use-waiting-alerts";
import { relativeTime } from "@/lib/format";

const DAY = 86_400_000;

export function SettingsPage() {
  const settings = useSettings();
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Credentials are stored in Windows Credential Manager and read only by the local server. The browser never sees them."
      />
      <Frame>
        <FrameHeader>
          <FrameTitle>Credentials</FrameTitle>
          <FrameDescription>Each one is checked against its service when this page loads.</FrameDescription>
        </FrameHeader>
        <FramePanel className="p-0">
          {settings.isPending && <div className="px-5 py-4 text-muted-foreground text-sm">Checking…</div>}
          {settings.isError && <div className="px-5 py-4 text-destructive text-sm">{settings.error.message}</div>}
          <ul className="divide-y">
            {settings.data?.credentials.map((c) => (
              <GitHubTokenRow key={c.id} status={c} />
            ))}
          </ul>
        </FramePanel>
      </Frame>
      <NotificationsFrame />
      {settings.data?.rateLimit && (
        <p className="mt-3 text-muted-foreground text-xs">
          GitHub API: {settings.data.rateLimit.remaining.toLocaleString()} of {settings.data.rateLimit.limit.toLocaleString()} requests left this
          hour (cached 304 responses are free).
        </p>
      )}
    </>
  );
}

function NotificationsFrame() {
  const notify = useNotifyPreference();
  return (
    <Frame className="mt-4">
      <FrameHeader>
        <FrameTitle>Notifications</FrameTitle>
        <FrameDescription>While the dashboard is open (even in a background tab), it can alert you when a run starts waiting for approval.</FrameDescription>
      </FrameHeader>
      <FramePanel>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={notify.on} disabled={notify.permission === "unsupported" || (notify.permission === "denied" && !notify.on)} onCheckedChange={(v) => void notify.set(v)} />
          Desktop notification when a run waits for store-release approval
        </label>
        {notify.permission === "denied" && <p className="mt-2 text-muted-foreground text-sm">Notifications are blocked for this site in the browser's settings.</p>}
      </FramePanel>
    </Frame>
  );
}

function StatusLabel({ status }: { status: CredentialStatus }) {
  if (!status.set) return <Badge variant="warning">Not set</Badge>;
  if (status.ok === false) return <Badge variant="error">Not working</Badge>;
  const soon = status.expiresAt && new Date(status.expiresAt).getTime() - Date.now() < 7 * DAY;
  return <Badge variant={soon ? "warning" : "success"}>{soon ? `Expires ${relativeTime(status.expiresAt)}` : "Verified"}</Badge>;
}

function GitHubTokenRow({ status }: { status: CredentialStatus }) {
  const [token, setToken] = useState("");
  const { save, clear } = useGitHubToken();
  const submit = () =>
    save.mutate(token, {
      onSuccess: () => {
        setToken("");
        toast.success("Token saved to Credential Manager");
      },
      onError: (e) => toast.error(e.message),
    });

  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-medium">{status.label}</div>
          <div className="text-muted-foreground text-sm">{status.purpose}</div>
        </div>
        <StatusLabel status={status} />
      </div>
      <div className="text-sm">
        {status.detail}
        {status.source === "env" && " (from BUILD_DASHBOARD_GITHUB_TOKEN)"}
        {status.expiresAt && ` · expires ${new Date(status.expiresAt).toLocaleDateString()}`}
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && token) submit();
          }}
          placeholder={status.set ? "Paste a new token to replace it" : "github_pat_…"}
          aria-label="GitHub token"
          className="max-w-md"
        />
        <Button disabled={!token || save.isPending} onClick={submit}>
          Save
        </Button>
        {status.source === "keychain" && (
          <Button
            variant="outline"
            disabled={clear.isPending}
            onClick={() =>
              clear.mutate(undefined, {
                onSuccess: () => toast.success("Token removed from Credential Manager"),
                onError: (e) => toast.error(`Couldn't remove the token: ${e.message}`),
              })
            }
          >
            Remove
          </Button>
        )}
      </div>
      <details className="text-muted-foreground text-sm">
        <summary className="cursor-pointer">How to create this token</summary>
        <ol className="mt-2 list-inside list-decimal space-y-1">
          <li>GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.</li>
          <li>Resource owner: quixomatic. Repository access: Only select repositories → {REPO_SLUG}. Expiration: 90 days.</li>
          <li>Repository permissions: Actions read and write, Deployments read and write, Contents read-only (Metadata read-only is added automatically).</li>
          <li>Create it while signed in as the store-release reviewer, so approvals made here count as yours.</li>
        </ol>
      </details>
    </li>
  );
}
