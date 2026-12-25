// Uploads the demo clips in apps/site/media/demos to the `airwave-media` R2 bucket under content-hashed keys
// (demos/<name>.<sha256:10>.mp4) with a one-year immutable Cache-Control, then prints the DEMO_FILES map to
// paste into lib/media.ts. Needs a wrangler login on James's Cloudflare account (`pnpm dlx wrangler login`).
//   node apps/site/scripts/upload-media.mjs             upload, then print the map
//   node apps/site/scripts/upload-media.mjs --dry-run   print the map only
//   node apps/site/scripts/upload-media.mjs --check     fail unless lib/media.ts matches media/demos and every
//                                                       published URL serves the clip (add --offline to skip
//                                                       the network part); also `pnpm --filter site check-media`

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET = "airwave-media";
const WRANGLER = "wrangler@4.177.0";
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const NAME_RE = /^[a-z0-9-]+\.mp4$/;
const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, "../media/demos");
const mediaTs = resolve(here, "../lib/media.ts");
const args = new Set(process.argv.slice(2));

const files = readdirSync(dir).filter((f) => f.endsWith(".mp4")).sort();
const bad = files.filter((f) => !NAME_RE.test(f));
if (bad.length) {
  console.error(`Clip names must match ${NAME_RE}: ${bad.join(", ")}`);
  process.exit(1);
}
const entries = files.map((file) => {
  const hash = createHash("sha256").update(readFileSync(join(dir, file))).digest("hex").slice(0, 10);
  const name = file.slice(0, -".mp4".length);
  return { file, name, key: `${name}.${hash}.mp4` };
});

if (args.has("--check")) {
  await check();
} else {
  if (!args.has("--dry-run")) entries.forEach(upload);
  console.log("\nconst DEMO_FILES = {");
  for (const { name, key } of entries) {
    console.log(`  ${/^[a-z]+$/.test(name) ? name : JSON.stringify(name)}: "${key}",`);
  }
  console.log("} as const;");
}

function upload({ file, key }) {
  // Runs from media/demos with a validated bare file name, so no path or argument needs shell quoting beyond the
  // fixed Cache-Control value (pnpm is a .cmd shim on Windows, which needs a shell).
  const win = process.platform === "win32";
  const cmd = [
    "dlx", WRANGLER, "r2", "object", "put", `${BUCKET}/demos/${key}`, "--remote",
    "--file", file, "--content-type", "video/mp4", "--cache-control", win ? `"${CACHE_CONTROL}"` : CACHE_CONTROL,
  ];
  execFileSync("pnpm", cmd, { cwd: dir, stdio: "inherit", shell: win });
}

async function check() {
  const src = readFileSync(mediaTs, "utf8");
  const origin = src.match(/MEDIA_ORIGIN = "([^"]+)"/)?.[1];
  const block = src.match(/DEMO_FILES = \{([\s\S]*?)\}/)?.[1] ?? "";
  const mapped = new Map([...block.matchAll(/"?([a-z0-9-]+)"?:\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const problems = [];
  if (!origin) problems.push("MEDIA_ORIGIN not found in lib/media.ts");
  for (const { name, key } of entries) {
    if (!mapped.has(name)) problems.push(`${name}: in media/demos but missing from DEMO_FILES`);
    else if (mapped.get(name) !== key) problems.push(`${name}: DEMO_FILES has ${mapped.get(name)}, media/demos hashes to ${key} (re-run the upload)`);
  }
  for (const name of mapped.keys()) {
    if (!entries.some((e) => e.name === name)) problems.push(`${name}: in DEMO_FILES but no media/demos/${name}.mp4`);
  }
  if (origin && !args.has("--offline")) {
    for (const { file, key } of entries) {
      const url = `${origin}/demos/${key}`;
      try {
        const res = await fetch(url, { method: "HEAD" });
        const size = Number(res.headers.get("content-length"));
        if (!res.ok) problems.push(`${url}: HTTP ${res.status}`);
        else if (size !== statSync(join(dir, file)).size) problems.push(`${url}: size ${size} differs from ${file}`);
        else if (!res.headers.get("cache-control")?.includes("immutable")) problems.push(`${url}: Cache-Control is not immutable`);
      } catch (err) {
        problems.push(`${url}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  if (problems.length) {
    console.error(`Demo media check failed:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`Demo media OK: ${entries.length} clips match lib/media.ts${args.has("--offline") ? "" : " and are served from " + origin}.`);
}
