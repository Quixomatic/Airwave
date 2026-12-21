#!/usr/bin/env bun
/** Fails if the built UI contains anything that looks like a credential. The UI never needs one. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const DIST = join(import.meta.dir, "..", "dist");
const PATTERNS: [string, RegExp][] = [
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(js|html|css|json|map)$/.test(name)) files.push(path);
  }
};
walk(DIST);

const hits = files.flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return PATTERNS.filter(([, re]) => re.test(text)).map(([what]) => `${what} in ${file}`);
});
if (hits.length) {
  console.error("Credential-like strings in the UI bundle:\n" + hits.join("\n"));
  process.exit(1);
}
console.log(`check-bundle: ${files.length} files, no credentials`);
