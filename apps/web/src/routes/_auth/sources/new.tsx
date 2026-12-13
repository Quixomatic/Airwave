import { Button } from "@airwave/ui/components/button";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@airwave/ui/components/frame";
import { Input } from "@airwave/ui/components/input";
import { Label } from "@airwave/ui/components/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@airwave/ui/components/select";
import { Switch } from "@airwave/ui/components/switch";
import { isHttpsDowngrade, lanHostWarning } from "@airwave/api/services/plex/lan-host";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, TriangleAlert, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useConfirm } from "@/components/confirm-dialog";
import { trpc, trpcClient } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/sources/new")({
  staticData: { breadcrumb: "New source" },
  validateSearch: (search: Record<string, unknown>): { sourceId?: string } => ({
    sourceId: typeof search.sourceId === "string" ? search.sourceId : undefined,
  }),
  component: NewSource,
});

type PlexServer = Awaited<ReturnType<typeof trpcClient.plex.listServers.query>>[number];
type PlexAuth = { clientId: string; token: string; email: string };

function NewSource() {
  const navigate = useNavigate();
  // Change connection: the source being edited. The form then stays on that source's server and
  // starts from its current address (scheme included, so HTTPS isn't silently dropped).
  const { sourceId } = Route.useSearch();
  const editing = useQuery({ ...trpc.sources.get.queryOptions({ id: sourceId ?? "" }), enabled: !!sourceId });
  const editingSource = editing.data;
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [connecting, setConnecting] = useState(false);
  const [auth, setAuth] = useState<PlexAuth | null>(null);
  const [servers, setServers] = useState<PlexServer[]>([]);
  const [machineId, setMachineId] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("32400");
  const [ssl, setSsl] = useState(false);
  const [webAppUrl, setWebAppUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const hostWarning = lanHostWarning(host);
  const prefilled = useRef(false);
  const wrongServer = !!editingSource && servers.length > 0 && machineId !== editingSource.machineIdentifier;

  useEffect(() => {
    if (!editingSource || servers.length === 0 || prefilled.current) return;
    prefilled.current = true;
    const server = servers.find((s) => s.clientIdentifier === editingSource.machineIdentifier);
    if (!server) return;
    setMachineId(server.clientIdentifier);
    try {
      const url = new URL(editingSource.baseUrl ?? "");
      setHost(url.hostname);
      setPort(url.port || (url.protocol === "https:" ? "443" : "80"));
      setSsl(url.protocol === "https:");
    } catch {
      selectServer(server);
    }
  }, [editingSource, servers]);

  const selectServer = (server: PlexServer) => {
    setMachineId(server.clientIdentifier);
    const conn =
      server.connections.find((c) => c.local && !c.relay) ??
      server.connections.find((c) => !c.relay) ??
      server.connections[0];
    if (conn) {
      setHost(conn.address);
      setPort(String(conn.port));
      setSsl(false);
    }
  };

  const loadServers = async (clientId: string, token: string) => {
    const list = await trpcClient.plex.listServers.query({ clientId, token });
    setServers(list);
    if (list[0]) selectServer(list[0]);
  };

  const signInWithPlex = async () => {
    setConnecting(true);
    try {
      const pin = await trpcClient.plex.createAuthPin.mutate();
      const popup = window.open(pin.authUrl, "plex-auth", "width=600,height=720");
      const deadline = Date.now() + 2 * 60 * 1000;

      const poll = async () => {
        if (Date.now() > deadline) {
          popup?.close();
          setConnecting(false);
          toast.error("Plex sign-in timed out. Try again.");
          return;
        }
        try {
          const res = await trpcClient.plex.checkAuthPin.query({
            pinId: pin.pinId,
            clientId: pin.clientId,
          });
          if (res.authorized) {
            popup?.close();
            setAuth({ clientId: pin.clientId, token: res.token, email: res.user.email });
            await loadServers(pin.clientId, res.token);
            setConnecting(false);
            return;
          }
        } catch {
          // transient poll error — keep trying until the deadline
        }
        window.setTimeout(poll, 2000);
      };
      window.setTimeout(poll, 2000);
    } catch (err) {
      setConnecting(false);
      toast.error(err instanceof Error ? err.message : "Plex sign-in failed");
    }
  };

  const save = async () => {
    if (!auth) return;
    const server = servers.find((s) => s.clientIdentifier === machineId);
    if (!server) {
      toast.error("Choose a server first.");
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const baseUrl = `${ssl ? "https" : "http"}://${host}:${port}`;
      // Compare against what's stored NOW (a failed save may have changed it), not a cached copy. Add
      // Source re-saving an already-connected server gets the same check as Change connection.
      const stored = sourceId
        ? (await editing.refetch()).data
        : (await trpcClient.sources.list.query()).find((s) => s.machineIdentifier === server.clientIdentifier);
      const allowInsecure = isHttpsDowngrade(stored?.baseUrl, baseUrl);
      if (
        allowInsecure &&
        !(await confirm({
          title: "Switch this source to plain HTTP?",
          description:
            "It currently connects to Plex over HTTPS. Without SSL, the Plex token is sent unencrypted on your network.",
          confirmLabel: "Use HTTP",
          destructive: true,
        }))
      )
        return;
      const result = await trpcClient.plex.saveConnection.mutate({
        sourceId,
        allowInsecure: allowInsecure || undefined,
        clientId: auth.clientId,
        token: auth.token,
        name: server.name,
        machineIdentifier: server.clientIdentifier,
        baseUrl,
        webAppUrl: webAppUrl.trim() || undefined,
      });
      toast.success("Plex server connected.");
      navigate({ to: "/sources/$sourceId", params: { sourceId: result.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save connection");
      if (sourceId) void editing.refetch();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div>
      {confirmDialog}
      <Frame>
        <FrameHeader>
          <FrameTitle className="flex items-center gap-2">
            <Tv className="text-primary h-5 w-5" />{" "}
            {editingSource ? `Change connection — ${editingSource.name}` : "Add a Plex server"}
          </FrameTitle>
          <FrameDescription>
            Sign in with Plex, pick your server, and confirm the connection details. Re-adding a server
            you've already connected updates its connection in place — channels and settings are kept.
          </FrameDescription>
        </FrameHeader>
        <FramePanel className="space-y-6">
          {!auth ? (
            <Button size="lg" onClick={signInWithPlex} disabled={connecting}>
              {connecting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Tv className="mr-2 h-4 w-4" />
              )}
              Sign in with Plex
            </Button>
          ) : (
            <div className="space-y-5">
              <p className="text-muted-foreground text-sm">
                Signed in as <strong>{auth.email}</strong>
              </p>

              <div className="space-y-2">
                <Label htmlFor="server">Server</Label>
                <Select
                  value={machineId}
                  onValueChange={(v) => {
                    const s = servers.find((x) => x.clientIdentifier === v);
                    if (s) selectServer(s);
                  }}
                >
                  <SelectTrigger id="server" className="w-full">
                    <SelectValue>
                      {(v) =>
                        servers.find((x) => x.clientIdentifier === v)?.name ?? "No servers found"
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {servers.map((s) => (
                      <SelectItem key={s.clientIdentifier} value={s.clientIdentifier}>
                        {s.name}
                        {s.owned ? "" : " (shared)"}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {wrongServer && (
                  <p className="flex items-start gap-1.5 text-xs text-amber-600">
                    <TriangleAlert className="mt-px size-3.5 shrink-0" />
                    This isn't the server for {editingSource?.name}. Pick that server to change its connection
                    {servers.some((x) => x.clientIdentifier === editingSource?.machineIdentifier)
                      ? "."
                      : " — this Plex account can't see it, so sign in with the account that owns it."}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-[1fr_auto] gap-3">
                <div className="space-y-2">
                  <Label htmlFor="host">Hostname or IP address</Label>
                  <Input id="host" value={host} onChange={(e) => setHost(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="port">Port</Label>
                  <Input
                    id="port"
                    className="w-24"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </div>
              </div>
              <p className="text-muted-foreground -mt-3 text-xs">
                TVs stream straight from this address on your LAN, so it must be reachable from them — not
                just from the Airwave server. If Plex runs in Docker, use the host machine's LAN IP and
                Plex's published port.
              </p>
              {hostWarning && (
                <p className="-mt-2 flex items-start gap-1.5 text-xs text-amber-600">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" />
                  {hostWarning}
                </p>
              )}

              <label className="flex items-center gap-2 text-sm">
                <Switch checked={ssl} onCheckedChange={(v) => setSsl(v === true)} />
                Use SSL
              </label>

              <div className="space-y-2">
                <Label htmlFor="webapp">Web App URL (optional)</Label>
                <Input
                  id="webapp"
                  placeholder="https://…"
                  value={webAppUrl}
                  onChange={(e) => setWebAppUrl(e.target.value)}
                />
              </div>

              <div className="flex gap-2">
                <Button onClick={save} disabled={saving || !host || wrongServer}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save connection
                </Button>
                <Button
                  variant="ghost"
                  render={<Link to="/sources" />}
                  disabled={saving}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}
