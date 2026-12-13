import type { PrismaClient } from "@airwave/db";

import { resolveConnectionUrls } from "./client";
import { encryptToken } from "./token";

export type SaveConnectionInput = {
  clientId: string;
  token: string;
  name: string;
  machineIdentifier: string;
  baseUrl: string;
  webAppUrl?: string;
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

/**
 * What a re-save of an already-connected server (Change connection) writes: the new connection, but
 * never the label (a rename stays), and the Web App URL override only when a new one was entered.
 */
export function reconnectUpdate(data: SourceData, enteredWebAppUrl: string | undefined) {
  const { name: _name, webAppUrl, ...connection } = data;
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
  const existing = await prisma.mediaSource.findFirst({
    where: { machineIdentifier: input.machineIdentifier },
  });
  return existing
    ? prisma.mediaSource.update({ where: { id: existing.id }, data: reconnectUpdate(data, input.webAppUrl) })
    : prisma.mediaSource.create({ data });
}
