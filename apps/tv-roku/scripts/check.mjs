/**
 * `pnpm -F tv-roku check` — validate the whole channel with bsc (BrighterScript + bslint + auto-findnode) without
 * writing a build, and fail on ANY diagnostic (warnings included), so a lint regression can't slip into a sideload.
 * Validates both the app (bsconfig.json) and the off-device test build (bsconfig.test.json).
 * Runs under Node, like bsc itself: bsc's plugin loader doesn't work under Bun.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ProgramBuilder } from "brighterscript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let total = 0;
for (const project of ["bsconfig.json", "bsconfig.test.json"]) {
  const builder = new ProgramBuilder();
  await builder.run({
    cwd: root,
    project: join(root, project),
    copyToStaging: false,
    createPackage: false,
    watch: false,
    logLevel: "warn",
  });
  const diagnostics = builder.getDiagnostics();
  total += diagnostics.length;
  console.log(`${project}: ${diagnostics.length} diagnostic(s)`);
}
if (total > 0) {
  console.error(`bsc check failed: ${total} diagnostic(s)`);
  process.exit(1);
}
