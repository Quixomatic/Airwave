import type { PrismaClient } from "@airwave/db";

import { badRequest, notFound } from "../errors";
import { resolveConnectionUrls } from "./client";
import { isHttpsDowngrade } from "./lan-host";
import { encryptToken } from "./token";

export type SaveConnectionInput = {
  clientId: string;
  token: string;
  name: string;
  machineIdentifier: string;
  baseUrl: string;
  webAppUrl?: string;
  /** Set by Change connection: the source being edited. The save must target this source's server. */
  sourceId?: string;
  /** Explicit consent to replace an existing HTTPS `baseUrl` with plain HTTP. */
  allowInsecure?: boolean;
};

type SourceData = {
  type: "PLEX";
  name: string;
  baseUrl: string;
  remoteUrl: string | null;
  relayUrl: string | null;
  machineIdentifier: string;
  token: string;
  clientIdentifier: string;
  webAppUrl: string | null;
  ownerUserId: string;
  enabled: boolean;
  isDefault: boolean;
};

type ExistingSource = { id: string; machineIdentifier: string | null; baseUrl: string | null };

/**
 * Why a re-save of an existing source must be refused, or null if it's fine: Change connection must
 * stay on the source it was opened from, and must never silently downgrade HTTPS to HTTP (the Plex
 * token travels on the very next library request).
 */
export function reconnectProblem(
  existing: ExistingSource,
  input: Pick<SaveConnectionInput, "machineIdentifier" | "baseUrl" | "sourceId" | "allowInsecure">,
): string | null {
  if (input.sourceId && existing.machineIdentifier !== input.machineIdentifier) {
    return "The selected Plex server isn't this source's server. Pick the same server to change its connection.";
  }
  if (isHttpsDowngrade(existing.baseUrl, input.baseUrl) && !input.allowInsecure) {
    return "This source currently connects over HTTPS. Turn SSL back on, or confirm switching to plain HTTP.";
  }
  return null;
}

/**
 * What a re-save of an already-connected server (Change connection) writes: the new connection only.
 * The label, owner, enabled/default flags stay as they are, and the Web App URL override changes only
 * when a new one was entered.
 */
export function reconnectUpdate(data: SourceData, enteredWebAppUrl: string | undefined) {
  const { name: _name, webAppUrl, ownerUserId: _owner, enabled: _enabled, isDefault: _isDefault, ...connection } =
    data;
  return enteredWebAppUrl ? { ...connection, webAppUrl } : connection;
}

/** A plain-language reason a Plex address couldn't be reached, from Bun's fetch error codes. */
export function describeConnectError(err: unknown, baseUrl: string): string {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const detail = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? ""}`;
  if (/ALTNAME|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO|TLS|SSL/i.test(detail)) {
    return `Couldn't connect to ${baseUrl} over HTTPS: its certificate doesn't match this address. Plex's certificate only covers its *.plex.direct addresses, so use the plex.direct address or turn SSL off.`;
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|DNS/i.test(detail)) {
    return `Couldn't resolve the host in ${baseUrl}. Check the hostname. (*.plex.direct names can fail on routers with DNS-rebind protection — use the LAN IP instead.)`;
  }
  if (/ECONNREFUSED|ConnectionRefused|Unable to connect/i.test(detail)) {
    return `Nothing answered at ${baseUrl}. Check the host and port, and that Plex is running and its port is published.`;
  }
  if (/Timeout|timed out|AbortError/i.test(detail)) {
    return `${baseUrl} didn't respond in time. Check that the Airwave server can reach this address.`;
  }
  return `Couldn't connect to Plex at ${baseUrl}${e?.message ? `: ${e.message}` : "."}`;
}

/**
 * Check, BEFORE anything is saved or the Plex token is sent, that `baseUrl` answers as the selected
 * Plex server. `/identity` is unauthenticated, so an unreachable, mistyped, or certificate-mismatched
 * address — or a different server — is refused with a clear message instead of being stored.
 */
export async function verifyPlexEndpoint(
  baseUrl: string,
  machineIdentifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}/identity`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw badRequest(describeConnectError(err, baseUrl));
  }
  if (!res.ok) throw badRequest(`Plex at ${baseUrl} answered with HTTP ${res.status}. Check the host and port.`);
  const body = (await res.json().catch(() => null)) as { MediaContainer?: { machineIdentifier?: string } } | null;
  const found = body?.MediaContainer?.machineIdentifier;
  if (!found) throw badRequest(`${baseUrl} didn't answer like a Plex server. Check the host and port.`);
  if (found !== machineIdentifier) {
    throw badRequest(`${baseUrl} is a different Plex server than the one selected. Check the host and port.`);
  }
}

/** Create the MediaSource for a Plex server, or update it in place when it's already connected. */
export async function saveConnection(prisma: PrismaClient, input: SaveConnectionInput, ownerUserId: string) {
  const select = { id: true, machineIdentifier: true, baseUrl: true } as const;
  const findExisting = () =>
    input.sourceId
      ? prisma.mediaSource.findUnique({ where: { id: input.sourceId }, select })
      : prisma.mediaSource.findFirst({ where: { machineIdentifier: input.machineIdentifier }, select });
  const check = (existing: ExistingSource | null) => {
    if (input.sourceId && !existing) throw notFound("Source not found.");
    const problem = existing && reconnectProblem(existing, input);
    if (problem) throw badRequest(problem);
  };

  // Refuse a save that can't be allowed before making any outbound request to the entered address.
  check(await findExisting());
  await verifyPlexEndpoint(input.baseUrl, input.machineIdentifier);
  // Capture the server's current off-network connection URIs (remote/relay) so a TV app
  // away from home can fall back to them. Best-effort — the hourly plex-connection-refresh
  // job keeps them current (and handles dynamic-WAN-IP drift), so a hiccup here is fine.
  const conns = await resolveConnectionUrls(input.clientId, input.token, input.machineIdentifier).catch(
    () => null,
  );
  const data: SourceData = {
    type: "PLEX",
    name: input.name,
    baseUrl: input.baseUrl,
    remoteUrl: conns?.remoteUrl ?? null,
    relayUrl: conns?.relayUrl ?? null,
    machineIdentifier: input.machineIdentifier,
    token: encryptToken(input.token), // encrypted at rest — decrypt via services/plex/token
    clientIdentifier: input.clientId,
    webAppUrl: input.webAppUrl ?? null,
    ownerUserId,
    enabled: true,
    isDefault: true,
  };

  // Decide create-vs-update after the network calls (a save that finished meanwhile is seen), and
  // re-check, since the stored connection may have changed.
  const existing = await findExisting();
  check(existing);
  if (!existing) return prisma.mediaSource.create({ data });

  // Write only if the connection we checked is still the stored one, so a concurrent save can't turn a
  // checked HTTP → HTTP change into an unconsented HTTPS → HTTP downgrade.
  const update = reconnectUpdate(data, input.webAppUrl);
  const { count } = await prisma.mediaSource.updateMany({
    where: { id: existing.id, baseUrl: existing.baseUrl },
    data: update,
  });
  if (count === 0) throw badRequest("This source's connection changed while saving. Reload and try again.");
  // Sync and acknowledge THIS save's connection, even if another save lands right after it.
  const row = await prisma.mediaSource.findUniqueOrThrow({ where: { id: existing.id } });
  return { ...row, ...update };
}
