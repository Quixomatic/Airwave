import { timingSafeEqual } from "node:crypto";

import { createMiddleware } from "hono/factory";

/**
 * The dashboard binds to 127.0.0.1 and has no login, so these checks stand in for one:
 *  - Host must be the dashboard's own loopback host:port, which defeats DNS rebinding (a remote page that resolves its
 *    own name to 127.0.0.1 still sends its own Host).
 *  - Anything that isn't GET/HEAD must carry a matching Origin and the per-launch CSRF token, so another local page or
 *    a cross-site form can't approve, start or cancel a run. Cross-origin pages can't read GET responses (no CORS).
 */
export function allowedHosts(ports: number[]): Set<string> {
  const hosts = new Set<string>();
  for (const port of ports) {
    hosts.add(`127.0.0.1:${port}`);
    hosts.add(`localhost:${port}`);
  }
  return hosts;
}

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function localGuard(opts: { ports: number[]; csrf: string }) {
  const hosts = allowedHosts(opts.ports);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  return createMiddleware(async (c, next) => {
    const host = c.req.header("host") ?? "";
    if (!hosts.has(host)) return c.json({ error: "Forbidden host" }, 403);
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD") {
      const origin = c.req.header("origin") ?? "";
      if (!origins.has(origin)) return c.json({ error: "Forbidden origin" }, 403);
      const token = c.req.header("x-csrf-token") ?? "";
      if (!sameToken(token, opts.csrf)) return c.json({ error: "Missing or wrong CSRF token" }, 403);
    }
    await next();
  });
}

/** Security headers for every response: no framing (the Approve button can't be clickjacked), a same-origin CSP. */
export const securityHeaders = createMiddleware(async (c, next) => {
  await next();
  c.header("X-Frame-Options", "DENY");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
});
