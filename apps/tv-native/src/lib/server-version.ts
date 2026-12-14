/**
 * The connected Airwave server's version, read from its public `/api/identity` handshake
 * ({ product: "airwave", version, instanceId, name } — unauthenticated, permissive CORS, served since v0.14.63).
 * Fetched once per server per app session (the hook caches it); never polled.
 *
 *  - `known`        — the server answered with its version.
 *  - `unknown`      — a server answered, but not with a version (an older server without /api/identity).
 *  - `disconnected` — no server configured, or it couldn't be reached.
 */
export type ServerVersion = { status: "known"; version: string } | { status: "unknown" } | { status: "disconnected" };

/** The version from an `/api/identity` body, or null when the body isn't an Airwave identity. */
export function parseIdentityVersion(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { product, version } = body as { product?: unknown; version?: unknown };
  if (product !== "airwave" || typeof version !== "string") return null;
  const v = version.trim();
  return v === "" ? null : v;
}

/** Ask the server at `base` for its version. Never throws. */
export async function fetchServerVersion(
  base: string,
  fetchImpl: (url: string) => Promise<Response> = (url) => fetch(url),
  timeoutMs = 7000,
): Promise<ServerVersion> {
  if (!base) return { status: "disconnected" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });
  let res: Response;
  try {
    res = await Promise.race([fetchImpl(`${base}/api/identity`), timeout]);
  } catch {
    return { status: "disconnected" };
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) return { status: "unknown" };
  const version = parseIdentityVersion(await res.json().catch(() => null));
  return version ? { status: "known", version } : { status: "unknown" };
}

/** The value for the Server page's "Server version" stat. `undefined` = still asking. */
export function serverVersionValue(v: ServerVersion | undefined): string {
  if (!v) return "Checking…";
  if (v.status === "known") return v.version;
  if (v.status === "unknown") return "Unknown";
  return "Not connected";
}

/** The About page's line under the app version — null (show nothing) until connected. */
export function serverVersionLine(v: ServerVersion | undefined): string | null {
  if (!v || v.status === "disconnected") return null;
  return v.status === "known" ? `Server version ${v.version}` : "Server version unknown";
}
