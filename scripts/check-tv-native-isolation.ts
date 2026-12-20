#!/usr/bin/env bun
/**
 * Proves a change leaves apps/tv-native untouched. Written for the apps/tv-mobile work, where both apps live in
 * one pnpm workspace (stock react-native next to the react-native-tvos fork).
 *
 *   bun scripts/check-tv-native-isolation.ts [--base origin/main] [--save <file>] [--compare <file>] [--skip-tests]
 *
 * Checks:
 *   1. no file under apps/tv-native differs from the base ref (committed, staged, unstaged or untracked)
 *   2. tv-native's pnpm-lock.yaml closure (its importer plus every package/snapshot it reaches) is identical to the base
 *   3. the installed environment tv-native builds from: the hidden react-native hoist target, its Expo prebuild
 *      config (phone/tablet and EXPO_TV=1) and its Expo module autolinking for apple and android.
 *      --save records it (run on the base checkout); --compare diffs against that record.
 *   4. tv-native's typecheck and unit tests pass (skip with --skip-tests)
 *
 * Exits 1 if any check fails, and prints a markdown summary for the PR body.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { closure, type Lock } from "./tv-native-closure";

const ROOT = join(import.meta.dir, "..");
const APP = join(ROOT, "apps", "tv-native");
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const base = opt("--base") ?? "origin/main";
const saveTo = opt("--save");
const compareTo = opt("--compare");
const skipTests = args.includes("--skip-tests");

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];

function run(cmd: string[], cwd = ROOT, env: Record<string, string> = {}) {
  const p = Bun.spawnSync(cmd, { cwd, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

// ── 1. No diff under apps/tv-native ─────────────────────────────────────────
{
  const diff = run(["git", "diff", "--name-only", base, "--", "apps/tv-native"]);
  const untracked = run(["git", "ls-files", "--others", "--exclude-standard", "--", "apps/tv-native"]);
  const failed = [diff, untracked].find((r) => r.code !== 0);
  const files = [diff.out.trim(), untracked.out.trim()].filter(Boolean).join("\n");
  results.push(
    failed
      ? { name: "No changes under apps/tv-native", ok: false, detail: "git failed: " + failed.err.trim() }
      : { name: "No changes under apps/tv-native", ok: files === "", detail: files === "" ? "0 files" : files },
  );
}

// ── 2. Lockfile closure ─────────────────────────────────────────────────────
{
  const baseLock = run(["git", "show", base + ":pnpm-lock.yaml"]);
  if (baseLock.code !== 0) {
    results.push({ name: "tv-native lockfile closure unchanged", ok: false, detail: "could not read pnpm-lock.yaml at " + base });
  } else {
    const a = closure(Bun.YAML.parse(baseLock.out) as Lock);
    const b = closure(Bun.YAML.parse(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8")) as Lock);
    const parsed = JSON.parse(b);
    const n = Object.keys(parsed.snapshots).length + " resolved packages across " + Object.keys(parsed.importers).length + " importers";
    results.push({ name: "tv-native lockfile closure unchanged", ok: a === b, detail: a === b ? n + ", byte-identical" : "closure differs from " + base });
  }
}

// ── 3. Installed environment fingerprint ────────────────────────────────────
function fingerprint() {
  const hoist = join(ROOT, "node_modules", ".pnpm", "node_modules", "react-native");
  const node = process.execPath.endsWith("bun.exe") || process.execPath.endsWith("bun") ? "node" : process.execPath;
  const expoCli = join(APP, "node_modules", "expo", "bin", "cli");
  const autolink = join(APP, "node_modules", ".bin", process.platform === "win32" ? "expo-modules-autolinking.CMD" : "expo-modules-autolinking");
  const config = (env: Record<string, string>) => {
    const r = run([node, expoCli, "config", "--type", "prebuild", "--json"], APP, env);
    return r.code === 0 ? JSON.parse(r.out) : { error: r.err.trim() };
  };
  const link = (platform: string, env: Record<string, string> = {}) => {
    const r = run([autolink, "resolve", "--platform", platform, "--json"], APP, env);
    return r.code === 0 ? JSON.parse(r.out) : { error: r.err.trim() };
  };
  return {
    hiddenHoist: existsSync(hoist) ? realpathSync(hoist).replace(ROOT, "<root>").replace(/\\/g, "/") : null,
    expoConfig: config({}),
    expoConfigTv: config({ EXPO_TV: "1" }),
    autolinkingApple: link("apple"),
    autolinkingAppleTv: link("apple", { EXPO_TV: "1" }),
    autolinkingAndroid: link("android"),
  };
}

if (saveTo || compareTo) {
  // Read the baseline first, so --save and --compare naming the same file still compares against the old record.
  const before = compareTo ? (JSON.parse(readFileSync(compareTo, "utf8")) as Record<string, unknown>) : null;
  const fp = fingerprint();
  const errors = Object.entries(fp).filter(([, v]) => v && typeof v === "object" && "error" in (v as object)).map(([k]) => k);
  if (saveTo) {
    if (errors.length) results.push({ name: "tv-native install fingerprint saved", ok: false, detail: "not saved; could not compute: " + errors.join(", ") });
    else writeFileSync(saveTo, JSON.stringify(fp, null, 2));
  }
  if (before) {
    const changed = Object.keys(fp).filter((k) => JSON.stringify(before[k]) !== JSON.stringify((fp as Record<string, unknown>)[k]));
    results.push({
      name: "tv-native install fingerprint unchanged (hoist, Expo config, autolinking)",
      ok: changed.length === 0 && errors.length === 0,
      detail: errors.length ? "could not compute: " + errors.join(", ") : changed.length ? "changed: " + changed.join(", ") : "hoist → " + fp.hiddenHoist + "; 5 configs identical",
    });
  }
}

// ── 4. Typecheck + tests ────────────────────────────────────────────────────
if (!skipTests) {
  const tsc = run(["node", join(APP, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "-p", APP]);
  results.push({ name: "tv-native typecheck", ok: tsc.code === 0, detail: tsc.code === 0 ? "tsc --noEmit clean" : (tsc.out + tsc.err).trim().split("\n").slice(0, 10).join("\n") });
  const test = run(["bun", "test"], APP);
  const summary = (test.out + test.err).split("\n").filter((l) => /^\s*\d+ (pass|fail)/.test(l)).map((l) => l.trim()).join(", ");
  results.push({ name: "tv-native unit tests", ok: test.code === 0, detail: summary || "exit " + test.code });
}

// ── Report ──────────────────────────────────────────────────────────────────
console.log("### tv-native unchanged (vs " + base + ")\n");
console.log("| Check | Result | Detail |\n|---|---|---|");
for (const r of results) console.log("| " + r.name + " | " + (r.ok ? "✅ pass" : "❌ FAIL") + " | " + r.detail.replace(/\n/g, "<br>") + " |");
process.exit(results.every((r) => r.ok) ? 0 : 1);
