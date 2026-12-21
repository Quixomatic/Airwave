import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { BuildRecord } from "../shared/types";

/**
 * A disposable local cache. Build records are immutable once a run's artifact is uploaded, so they're kept by artifact
 * id for good. GitHub can always rebuild it; deleting the file only costs a re-read.
 */
export class Cache {
  private db: Database;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run(
      "CREATE TABLE IF NOT EXISTS artifact_records (artifact_id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, records TEXT NOT NULL, fetched_at TEXT NOT NULL)",
    );
    this.db.run("CREATE INDEX IF NOT EXISTS artifact_records_run ON artifact_records (run_id)");
  }

  records(artifactId: number): BuildRecord[] | null {
    const row = this.db.query<{ records: string }, [number]>("SELECT records FROM artifact_records WHERE artifact_id = ?").get(artifactId);
    return row ? (JSON.parse(row.records) as BuildRecord[]) : null;
  }

  recordsForRun(runId: number): BuildRecord[] {
    return this.db
      .query<{ records: string }, [number]>("SELECT records FROM artifact_records WHERE run_id = ? ORDER BY artifact_id")
      .all(runId)
      .flatMap((r) => JSON.parse(r.records) as BuildRecord[]);
  }

  /** Every cached build record with its run, for matching store builds back to runs. */
  allRecords(): { runId: number; record: BuildRecord }[] {
    return this.db
      .query<{ run_id: number; records: string }, []>("SELECT run_id, records FROM artifact_records")
      .all()
      .flatMap((r) => (JSON.parse(r.records) as BuildRecord[]).map((record) => ({ runId: r.run_id, record })));
  }

  saveRecords(artifactId: number, runId: number, records: BuildRecord[]): void {
    this.db
      .query("INSERT OR REPLACE INTO artifact_records (artifact_id, run_id, records, fetched_at) VALUES (?, ?, ?, ?)")
      .run(artifactId, runId, JSON.stringify(records), new Date().toISOString());
  }
}

export function defaultCachePath(): string {
  if (process.env.BUILD_DASHBOARD_CACHE) return process.env.BUILD_DASHBOARD_CACHE;
  const base = process.env.LOCALAPPDATA ?? process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  return join(base, "airwave-build-dashboard", "cache.db");
}
