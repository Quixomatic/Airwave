import type { PrismaClient } from "@airwave/db";

import { badRequest, notFound } from "../errors";
import { resolveConnectionUrls } from "./client";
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
  const wasHttps = existing.baseUrl?.toLowerCase().startsWith("https:") ?? false;
  if (wasHttps && input.baseUrl.toLowerCase().startsWith("http:") && !input.allowInsecure) {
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

/** Create the MediaSource for a Plex server, or update it in place when it's already connected. */
export async function saveConnection(prisma: PrismaClient, input: SaveConnectionInput, ownerUserId: string) {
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

  const select = { id: true, machineIdentifier: true, baseUrl: true } as const;
  const existing = input.sourceId
    ? await prisma.mediaSource.findUnique({ where: { id: input.sourceId }, select })
    : await prisma.mediaSource.findFirst({ where: { machineIdentifier: input.machineIdentifier }, select });
  if (input.sourceId && !existing) throw notFound("Source not found.");
  if (!existing) return prisma.mediaSource.create({ data });

  const problem = reconnectProblem(existing, input);
  if (problem) throw badRequest(problem);
  // Write only if the connection we checked is still the stored one, so a concurrent save can't turn a
  // checked HTTP → HTTP change into an unconsented HTTPS → HTTP downgrade.
  const { count } = await prisma.mediaSource.updateMany({
    where: { id: existing.id, baseUrl: existing.baseUrl },
    data: reconnectUpdate(data, input.webAppUrl),
  });
  if (count === 0) throw badRequest("This source's connection changed while saving. Reload and try again.");
  return prisma.mediaSource.findUniqueOrThrow({ where: { id: existing.id } });
}
