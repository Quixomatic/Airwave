/**
 * `pnpm -F tv-roku test` — off-device unit tests for the pure BrightScript logic (no Roku needed).
 * bsc transpiles bsconfig.test.json (source/lib/scrub.bs + tests/*.bs) into out/test, then
 * @rokucommunity/brs (a pure-JS BrightScript interpreter) runs it. The spec prints a
 * "SCRUB TESTS: N passed, M failed" summary; brs exits 0 even on a runtime error, so the summary is the verdict.
 * Runs under Node, like bsc itself: bsc's plugin loader doesn't work under Bun.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ProgramBuilder } from "brighterscript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "out", "test");
rmSync(staging, { recursive: true, force: true });

const builder = new ProgramBuilder();
await builder.run({
  cwd: root,
  project: join(root, "bsconfig.test.json"),
  createPackage: false,
  watch: false,
  logLevel: "warn",
});
if (builder.getDiagnostics().length > 0) {
  console.error("tests failed to compile");
  process.exit(1);
}

const source = join(staging, "source");
const files = readdirSync(source)
  .filter((f) => f.endsWith(".brs"))
  .map((f) => join(source, f));
const brs = join(root, "node_modules", "@rokucommunity", "brs", "bin", "cli.js");
const proc = spawnSync(process.execPath, [brs, ...files], { cwd: staging, encoding: "utf8" });
const output = (proc.stdout ?? "") + (proc.stderr ?? "");
process.stdout.write(output);

const summary = /SCRUB TESTS: (\d+) passed, (\d+) failed/.exec(output);
if (!summary || Number(summary[2]) > 0 || Number(summary[1]) === 0) {
  console.error(summary ? "scrub tests failed" : "scrub tests did not finish (runtime error?)");
  process.exit(1);
}
