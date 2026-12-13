/**
 * Whether a Plex host saved as a source's `baseUrl` is likely reachable by TV clients on the LAN.
 *
 * TVs probe `baseUrl` first and fall back to the remote/relay URL when it doesn't answer, so a host
 * that only the Airwave container can reach (a Docker bridge IP, a container/service name, loopback)
 * makes every LAN client stream as "remote". Pure and dependency-free so the admin web can import it.
 */
export function lanHostWarning(rawHost: string): string | null {
  const host = canonicalHost(rawHost);
  if (!host) return null;

  if (host === "localhost" || host === "::1" || /^127\./.test(host)) {
    return "This is a loopback address. TVs can't reach it, so they'll stream from Plex's remote or relay connection instead. Use the Plex machine's LAN IP.";
  }

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 172 && b >= 16 && b <= 31) {
      return "This looks like a Docker network address (172.16.0.0/12). If Plex runs in Docker, TVs on your LAN can't reach it and will stream as remote. Use the host machine's LAN IP and Plex's published port instead.";
    }
    return null;
  }

  if (host === "host.docker.internal" || host.endsWith(".internal")) {
    return "This is a Docker-internal hostname. TVs on your LAN can't resolve it and will stream as remote. Use the host machine's LAN IP instead.";
  }

  if (!host.includes(".") && !host.includes(":")) {
    return "This looks like a container or service name. Unless your LAN's DNS resolves it, TVs can't reach it and will stream as remote. Use the Plex machine's LAN IP instead.";
  }

  return null;
}

/** Whether saving `nextBaseUrl` over `storedBaseUrl` would replace HTTPS with plain HTTP. */
export function isHttpsDowngrade(storedBaseUrl: string | null | undefined, nextBaseUrl: string): boolean {
  return (storedBaseUrl?.trim().toLowerCase().startsWith("https:") ?? false) && nextBaseUrl.trim().toLowerCase().startsWith("http:");
}

/** Lowercased host without brackets; IPv6 literals are canonicalized (`0:0:0:0:0:0:0:1` → `::1`). */
function canonicalHost(rawHost: string): string {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(":")) return host;
  try {
    return new URL(`http://[${host}]`).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return host;
  }
}
