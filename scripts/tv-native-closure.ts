import { posix } from "node:path";

/** The parts of a pnpm v9 lockfile the tv-native isolation check reads. */
export type Importer = Record<string, Record<string, { specifier: string; version: string }>>;
export type Lock = {
  importers: Record<string, Importer>;
  packages?: Record<string, unknown>;
  snapshots?: Record<string, { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }>;
  patchedDependencies?: Record<string, unknown>;
  overrides?: Record<string, unknown>;
};

/** A dependency's snapshot key: "name@version", or the version itself for an alias ("npm:react-native-tvos@…" resolves to "react-native-tvos@…"). */
export function snapshotKey(name: string, version: string): string {
  return /^(@[^/@()]+\/)?[a-z][^@()]*@/i.test(version) ? version : name + "@" + version;
}

/**
 * Everything tv-native resolves: its importer, the workspace packages it links (each one's importer, followed the
 * same way) and every snapshot reachable from them. Throws if a referenced importer or snapshot is missing.
 */
export function closure(lock: Lock): string {
  if (!lock.importers["apps/tv-native"]) throw new Error("apps/tv-native importer missing from the lockfile");
  const importers = new Set<string>();
  const seen = new Set<string>();
  const queue: string[] = [];
  const addImporter = (path: string) => {
    if (importers.has(path)) return;
    const imp = lock.importers[path];
    if (!imp) throw new Error("linked importer " + path + " missing from the lockfile");
    importers.add(path);
    for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, dep] of Object.entries(imp[group] ?? {})) add(path, name, dep.version);
    }
  };
  const add = (owner: string | null, name: string, version: string) => {
    if (version.startsWith("link:")) {
      if (owner === null) throw new Error("snapshot links " + name + " to " + version);
      addImporter(posix.normalize(posix.join(owner, version.slice(5))));
      return;
    }
    const key = snapshotKey(name, version);
    if (seen.has(key)) return;
    if (!lock.snapshots?.[key]) throw new Error("snapshot " + key + " missing from the lockfile");
    seen.add(key);
    queue.push(key);
  };
  addImporter("apps/tv-native");
  while (queue.length) {
    const snap = lock.snapshots![queue.shift()!]!;
    for (const deps of [snap.dependencies, snap.optionalDependencies]) {
      for (const [name, version] of Object.entries(deps ?? {})) add(null, name, version);
    }
  }
  const pkgKey = (k: string) => k.replace(/\(.*$/, "");
  const keys = [...seen].sort();
  const out = {
    importers: Object.fromEntries([...importers].sort().map((p) => [p, lock.importers[p]])),
    overrides: lock.overrides ?? null,
    patchedDependencies: lock.patchedDependencies ?? null,
    snapshots: Object.fromEntries(keys.map((k) => [k, lock.snapshots?.[k] ?? null])),
    packages: Object.fromEntries([...new Set(keys.map(pkgKey))].sort().map((k) => [k, lock.packages?.[k] ?? null])),
  };
  return JSON.stringify(out);
}
