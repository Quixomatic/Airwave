import { existsSync } from "node:fs";
import { join, relative } from "node:path";

import { serveStatic } from "hono/bun";

import { createApp } from "./app";
import { defaultCachePath } from "./cache";
import { osSecretStore } from "./secrets";

const HOST = "127.0.0.1";
const PORT = Number(process.env.BUILD_DASHBOARD_PORT ?? 5199);
const DEV = process.argv.includes("--dev");
const DIST = join(import.meta.dir, "..", "dist");

const { app } = createApp({ secrets: osSecretStore, ports: DEV ? [PORT, PORT - 1] : [PORT], cachePath: defaultCachePath() });

if (existsSync(join(DIST, "index.html"))) {
  // hono/bun's serveStatic resolves against the working directory.
  const root = relative(process.cwd(), DIST) || ".";
  app.use("/*", serveStatic({ root }));
  // Client-side routes (/runs/123, /settings) get the SPA shell.
  app.get("*", serveStatic({ path: join(root, "index.html") }));
} else if (!DEV) {
  console.warn("[build-dashboard] dist/ is missing: run `pnpm build` (or use `pnpm start`, which builds first).");
}

const server = Bun.serve({ hostname: HOST, port: PORT, fetch: app.fetch, idleTimeout: 255 });
const url = `http://${HOST}:${server.port}`;
console.log(`[build-dashboard] ${DEV ? "API (dev) on" : "Running at"} ${url}${DEV ? ` — open http://${HOST}:${PORT - 1}` : ""}`);

if (process.argv.includes("--open")) {
  const cmd =
    process.platform === "win32" ? ["cmd", "/c", "start", "", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  try {
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
  } catch {
    console.warn(`[build-dashboard] Couldn't open a browser. Open ${url} yourself.`);
  }
}
