// Copied from apps/tv-native/src/lib/server-version.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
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

/** Ask the server at `base` for its version. Never throws. The deadline covers the whole lookup (headers and
 *  body) and aborts the request when it expires. */
export async function fetchServerVersion(
  base: string,
  fetchImpl: (url: string, init: { signal: AbortSignal }) => Promise<Response> = (url, init) => fetch(url, { ...init, credentials: "omit" }),
  timeoutMs = 7000,
): Promise<ServerVersion> {
  if (!base) return { status: "disconnected" };
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error("timeout"));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([fetchImpl(`${base}/api/identity`, { signal: ctrl.signal }), deadline]);
    if (!res.ok) return { status: "unknown" };
    const text = await Promise.race([res.text(), deadline]);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { status: "unknown" };
    }
    const version = parseIdentityVersion(body);
    return version ? { status: "known", version } : { status: "unknown" };
  } catch {
    return { status: "disconnected" };
  } finally {
    clearTimeout(timer);
  }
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
