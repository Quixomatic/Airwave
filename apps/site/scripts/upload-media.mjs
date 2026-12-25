// Uploads the demo clips in apps/site/media/demos to the `airwave-media` R2 bucket under content-hashed keys
// (demos/<name>.<sha256:10>.mp4) with a one-year immutable Cache-Control, then prints the DEMO_FILES map to
// paste into lib/media.ts. Needs a wrangler login on James's Cloudflare account (`pnpm dlx wrangler login`).
//   node apps/site/scripts/upload-media.mjs [--dry-run]

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET = "airwave-media";
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../media/demos");
const dryRun = process.argv.includes("--dry-run");

const entries = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith(".mp4")).sort()) {
  const path = join(dir, file);
  const hash = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 10);
  const name = file.slice(0, -".mp4".length);
  const key = `${name}.${hash}.mp4`;
  entries.push([name, key]);
  if (dryRun) continue;
  const args = [
    "dlx", "wrangler@4", "r2", "object", "put", `${BUCKET}/demos/${key}`, "--remote",
    "--file", path, "--content-type", "video/mp4", "--cache-control", CACHE_CONTROL,
  ];
  // pnpm is a .cmd shim on Windows, which needs a shell, so quote the arguments that contain spaces or commas.
  const win = process.platform === "win32";
  execFileSync("pnpm", win ? args.map((a) => (/[\s,]/.test(a) ? `"${a}"` : a)) : args, { stdio: "inherit", shell: win });
}

console.log("\nconst DEMO_FILES = {");
for (const [name, key] of entries) {
  console.log(`  ${/^[a-z]+$/.test(name) ? name : JSON.stringify(name)}: "${key}",`);
}
console.log("} as const;");
