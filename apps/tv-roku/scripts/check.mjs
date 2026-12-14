/**
 * `pnpm -F tv-roku check` — validate the whole channel with bsc (BrighterScript + bslint + auto-findnode) without
 * writing a build, and fail on ANY diagnostic (warnings included), so a lint regression can't slip into a sideload.
 * Validates both the app (bsconfig.json) and the off-device test build (bsconfig.test.json).
 * Also fails on a namespace-shadowing local (see findNamespaceShadows).
 * Runs under Node, like bsc itself: bsc's plugin loader doesn't work under Bun.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ProgramBuilder,
  WalkMode,
  createVisitor,
  isFunctionExpression,
} from "brighterscript";

/**
 * Inside a namespace, bsc resolves a bare identifier that matches a function (or const) of the SAME namespace to
 * that member, even when a parameter or local of the same name is in scope (BrightScript is case-insensitive).
 * It transpiles silently, so `function stop(channelId, session)` sent the Api.session FUNCTION as the body. This
 * flags every parameter, assignment, and loop variable inside a namespaced function that shares a name with a
 * member of its namespace.
 */
export function findNamespaceShadows(program) {
  const members = new Map();
  const files = Object.values(program.files);
  const add = (ns, name, kind) => {
    const key = ns.toLowerCase();
    if (!members.has(key)) members.set(key, new Map());
    members.get(key).set(name.toLowerCase(), `${kind} ${ns}.${name}`);
  };
  for (const file of files) {
    const refs = file.parser?.references;
    if (!refs) continue;
    for (const fn of refs.functionStatements ?? []) {
      const ns = fn.namespaceName?.getName?.(0);
      if (ns) add(ns, fn.name.text, "function");
    }
    for (const c of refs.constStatements ?? []) {
      const ns = c.namespaceName?.getName?.(0);
      if (ns) add(ns, c.name.text, "const");
    }
  }

  const findings = [];
  for (const file of files) {
    const refs = file.parser?.references;
    if (!refs) continue;
    for (const fe of refs.functionExpressions ?? []) {
      const ns = fe.namespaceName?.getName?.(0);
      const nsMembers = ns && members.get(ns.toLowerCase());
      if (!nsMembers) continue;
      const fnName = fe.functionStatement?.name?.text ?? "(anonymous)";
      const check = (token) => {
        if (!token?.text) return;
        const hit = nsMembers.get(token.text.toLowerCase());
        if (hit) {
          findings.push(
            `${file.pkgPath}:${token.range.start.line + 1}: '${token.text}' in ${ns}.${fnName} shadows ${hit} (bsc rewrites it to the member)`,
          );
        }
      };
      for (const p of fe.parameters) check(p.name);
      fe.body.walk(
        createVisitor({
          AssignmentStatement: (st) => check(st.name),
          ForEachStatement: (st) => check(st.item),
          ForStatement: (st) => check(st.counterDeclaration?.name),
        }),
        { walkMode: WalkMode.visitStatements },
      );
    }
  }
  return findings;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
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
    const shadows = findNamespaceShadows(builder.program);
    for (const s of shadows) console.error(s);
    total += diagnostics.length + shadows.length;
    console.log(`${project}: ${diagnostics.length} diagnostic(s), ${shadows.length} namespace shadow(s)`);
  }
  if (total > 0) {
    console.error(`bsc check failed: ${total} problem(s)`);
    process.exit(1);
  }
}
