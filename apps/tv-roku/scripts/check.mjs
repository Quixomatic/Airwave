/**
 * `pnpm -F tv-roku check` — validate the whole channel with bsc (BrighterScript + bslint + auto-findnode) without
 * writing a build, and fail on ANY diagnostic (warnings included), so a lint regression can't slip into a sideload.
 * Validates both the app (bsconfig.json) and the off-device test build (bsconfig.test.json).
 * Also fails on a namespace-shadowing local (see findNamespaceShadows).
 * Runs under Node, like bsc itself: bsc's plugin loader doesn't work under Bun.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ProgramBuilder, WalkMode, createVisitor, isConstStatement } from "brighterscript";

/**
 * Inside a namespace, bsc resolves a bare identifier that matches a function or const of the SAME namespace to
 * that member, even when a parameter or local of the same name is in scope (BrightScript is case-insensitive).
 * It transpiles silently, so `function stop(channelId, session)` sent the Api.session FUNCTION as the body. This
 * flags every parameter, assignment, and loop variable inside a namespaced function that shares a name with a
 * member of its namespace.
 */
export function findNamespaceShadows(program) {
  const findings = new Set();
  // Per compiler scope (source, or a component's xml + its imports), so a member of one component's scope can't
  // flag a name in another scope that can't see it.
  for (const scope of Object.values(program.scopes)) {
    const lookup = scope.namespaceLookup;
    if (!lookup) continue;
    const membersOf = (ns) => {
      const entry = lookup.get(ns.toLowerCase());
      if (!entry) return null;
      const m = new Map();
      for (const name of Object.keys(entry.functionStatements ?? {})) m.set(name.toLowerCase(), `function ${ns}.${name}`);
      for (const st of entry.statements ?? []) {
        if (isConstStatement(st)) m.set(st.name.toLowerCase(), `const ${ns}.${st.name}`);
      }
      return m;
    };
    for (const file of scope.getAllFiles()) {
      const refs = file.parser?.references;
      if (!refs) continue;
      for (const fe of refs.functionExpressions ?? []) {
        const ns = fe.namespaceName?.getName?.(0);
        const nsMembers = ns && membersOf(ns);
        if (!nsMembers || nsMembers.size === 0) continue;
        const fnName = fe.functionStatement?.name?.text ?? "(anonymous)";
        const check = (token) => {
          if (!token?.text) return;
          const hit = nsMembers.get(token.text.toLowerCase());
          if (hit) {
            findings.add(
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
  }
  return [...findings];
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
