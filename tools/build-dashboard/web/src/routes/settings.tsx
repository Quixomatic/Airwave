import { Badge } from "@airwave/ui/components/badge";
import { Button } from "@airwave/ui/components/button";
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { Input } from "@airwave/ui/components/input";
import { Switch } from "@airwave/ui/components/switch";
import { Textarea } from "@airwave/ui/components/textarea";
import { REPO_SLUG } from "@shared/targets";
import type { CredentialStatus } from "@shared/types";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout";
import { useCredentials, useSettings } from "@/hooks/queries";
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
          <FrameDescription>Each one is checked against its service when this page loads. Only GitHub is required; the store ones are read-only and optional.</FrameDescription>
        </FrameHeader>
        <FramePanel className="p-0">
          {settings.isPending && <div className="px-5 py-4 text-muted-foreground text-sm">Checking…</div>}
          {settings.isError && <div className="px-5 py-4 text-destructive text-sm">{settings.error.message}</div>}
          <ul className="divide-y">
            {settings.data?.credentials.map((c) => (
              <CredentialRow key={c.id} status={c} playKeyFile={settings.data.playKeyFile} />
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
  if (!status.set) return <Badge variant="outline">Not set</Badge>;
  if (status.ok === false) return <Badge variant="error">Not working</Badge>;
  if (status.ok === null) return <Badge variant="outline">Not checked yet</Badge>;
  const soon = status.expiresAt && new Date(status.expiresAt).getTime() - Date.now() < 7 * DAY;
  return <Badge variant={soon ? "warning" : "success"}>{soon ? `Expires ${relativeTime(status.expiresAt)}` : "Verified"}</Badge>;
}

const HOW: Record<string, ReactNode> = {
  "github-token": (
    <ol className="mt-2 list-inside list-decimal space-y-1">
      <li>GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.</li>
      <li>Resource owner: quixomatic. Repository access: Only select repositories → {REPO_SLUG}. Expiration: 90 days.</li>
      <li>Repository permissions: Actions read and write, Deployments read and write, Contents read-only.</li>
      <li>Create it while signed in as the store-release reviewer, so approvals made here count as yours.</li>
    </ol>
  ),
  "expo-token": (
    <ol className="mt-2 list-inside list-decimal space-y-1">
      <li>expo.dev → the quixomatic account → Settings → Access tokens.</li>
      <li>Add a robot named airwave-build-dashboard with the Viewer role, then create a token for it.</li>
    </ol>
  ),
  "asc-key": (
    <ol className="mt-2 list-inside list-decimal space-y-1">
      <li>App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → Generate API Key.</li>
      <li>Access: Developer. Download the .p8 (once) and note the Key ID and the Issuer ID above the table.</li>
    </ol>
  ),
  "play-service-account": <p className="mt-2">The service-account key the EAS submit profiles use works here; the dashboard only reads track releases.</p>,
};

function CredentialRow({ status, playKeyFile }: { status: CredentialStatus; playKeyFile: string | null }) {
  const m = useCredentials();
  const after = (what: string) => ({
    onSuccess: () => toast.success(`${what} saved to Credential Manager`),
    onError: (e: Error) => toast.error(e.message),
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
      {status.set && (
        <div className={status.ok === false ? "text-destructive text-sm" : "text-sm"}>
          {status.detail}
          {status.source === "env" && " (from an environment variable)"}
          {status.expiresAt && ` · expires ${new Date(status.expiresAt).toLocaleDateString()}`}
        </div>
      )}
      {status.id === "github-token" && <SecretInput placeholder="github_pat_…" set={status.set} pending={m.github.isPending} onSave={(v, done) => m.github.mutate(v, { ...after("Token"), onSuccess: () => (done(), toast.success("Token saved to Credential Manager")) })} />}
      {status.id === "expo-token" && <SecretInput placeholder="Expo access token" set={status.set} pending={m.expo.isPending} onSave={(v, done) => m.expo.mutate(v, { ...after("Expo token"), onSuccess: () => (done(), toast.success("Expo token saved to Credential Manager")) })} />}
      {status.id === "asc-key" && <AscForm pending={m.asc.isPending} onSave={(body, done) => m.asc.mutate(body, { ...after("App Store Connect key"), onSuccess: () => (done(), toast.success("App Store Connect key saved to Credential Manager")) })} />}
      {status.id === "play-service-account" && (
        <PlayForm playKeyFile={playKeyFile} pending={m.play.isPending} onSave={(body, done) => m.play.mutate(body, { ...after("Play key"), onSuccess: () => (done(), toast.success("Play key saved to Credential Manager")) })} />
      )}
      <div className="flex flex-wrap items-center gap-3">
        {status.source === "keychain" && (
          <Button
            size="sm"
            variant="outline"
            disabled={m.clear.isPending}
            onClick={() =>
              m.clear.mutate(status.id, {
                onSuccess: () => toast.success(`${status.label} removed`),
                onError: (e) => toast.error(`Couldn't remove it: ${e.message}`),
              })
            }
          >
            Remove
          </Button>
        )}
        <details className="text-muted-foreground text-sm">
          <summary className="cursor-pointer">How to create this</summary>
          {HOW[status.id]}
        </details>
      </div>
    </li>
  );
}

function SecretInput({ placeholder, set, pending, onSave }: { placeholder: string; set: boolean; pending: boolean; onSave: (value: string, done: () => void) => void }) {
  const [value, setValue] = useState("");
  const save = () => value && onSave(value.trim(), () => setValue(""));
  return (
    <div className="flex flex-wrap gap-2">
      <Input
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
        }}
        placeholder={set ? "Paste a new value to replace it" : placeholder}
        aria-label={placeholder}
        className="max-w-md"
      />
      <Button disabled={!value || pending} onClick={save}>
        Save
      </Button>
    </div>
  );
}

function AscForm({ pending, onSave }: { pending: boolean; onSave: (body: { keyId: string; issuerId: string; privateKey?: string; path?: string }, done: () => void) => void }) {
  const [keyId, setKeyId] = useState("");
  const [issuerId, setIssuerId] = useState("");
  const [key, setKey] = useState("");
  const isPath = !key.includes("BEGIN") && /\.p8\s*$/i.test(key.trim());
  const ready = keyId && issuerId && key;
  return (
    <div className="grid max-w-xl gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="Key ID" aria-label="Key ID" autoComplete="off" />
        <Input value={issuerId} onChange={(e) => setIssuerId(e.target.value)} placeholder="Issuer ID" aria-label="Issuer ID" autoComplete="off" />
      </div>
      <Textarea
        value={key}
        onChange={(e) => setKey(e.target.value)}
        placeholder={"Paste the .p8 contents, or the path to it (C:\\…\\AuthKey_XXXXXXXXXX.p8)"}
        aria-label="Private key or its path"
        spellCheck={false}
        rows={3}
        className="font-mono text-xs"
      />
      <div>
        <Button
          disabled={!ready || pending}
          onClick={() =>
            onSave({ keyId: keyId.trim(), issuerId: issuerId.trim(), ...(isPath ? { path: key.trim() } : { privateKey: key }) }, () => {
              setKey("");
              setKeyId("");
              setIssuerId("");
            })
          }
        >
          Save key
        </Button>
      </div>
    </div>
  );
}

function PlayForm({ playKeyFile, pending, onSave }: { playKeyFile: string | null; pending: boolean; onSave: (body: { json?: string; path?: string }, done: () => void) => void }) {
  const [json, setJson] = useState("");
  return (
    <div className="grid max-w-xl gap-2">
      {playKeyFile && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button variant="outline" disabled={pending} onClick={() => onSave({ path: playKeyFile }, () => undefined)}>
            Import from this checkout
          </Button>
          <span className="truncate font-mono text-muted-foreground text-xs">{playKeyFile}</span>
        </div>
      )}
      <Textarea value={json} onChange={(e) => setJson(e.target.value)} placeholder="…or paste the service-account JSON" aria-label="Service-account JSON" spellCheck={false} rows={2} className="font-mono text-xs" />
      <div>
        <Button disabled={!json || pending} onClick={() => onSave({ json }, () => setJson(""))}>
          Save key
        </Button>
      </div>
    </div>
  );
}
