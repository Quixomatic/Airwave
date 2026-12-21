import { z } from "zod";

import { isTargetKey } from "../../shared/targets";
import type { BuildRecord } from "../../shared/types";
import type { Cache } from "../cache";
import { REPO_PATH, type GitHub } from "../github";
import { MAX_ENTRY_BYTES, listEntries, readEntry } from "../zip";

interface GhArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
}

/** eas-store.sh writes every field as a string (buildNumber may be empty). */
const recordFile = z.object({
  target: z.string(),
  app: z.string().default(""),
  platform: z.string().default(""),
  profile: z.string().default(""),
  version: z.string().default(""),
  buildNumber: z.string().default(""),
  sha: z.string().default(""),
  file: z.string().default(""),
  sizeBytes: z.string().default(""),
  buildMinutes: z.string().default(""),
  submit: z.string().default(""),
  validation: z.string().optional(),
});

const toNumber = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : null);

export function parseRecord(json: unknown, artifact: { id: number; name: string }): BuildRecord | null {
  const parsed = recordFile.safeParse(json);
  if (!parsed.success || !isTargetKey(parsed.data.target)) return null;
  const r = parsed.data;
  return {
    target: parsed.data.target as BuildRecord["target"],
    app: r.app,
    platform: r.platform,
    profile: r.profile,
    version: r.version,
    buildNumber: toNumber(r.buildNumber),
    sha: r.sha,
    file: r.file,
    sizeBytes: toNumber(r.sizeBytes),
    buildMinutes: toNumber(r.buildMinutes),
    submit: r.submit,
    validation: r.validation ?? null,
    artifactId: artifact.id,
    artifactName: artifact.name,
  };
}

/**
 * Reads the <target>.json build records out of a run's artifacts. Only the zip's directory and the small JSON entries
 * are fetched (HTTP range requests), never the 100 MB binaries, and each artifact is read once, then cached.
 */
export class RecordsService {
  private inflight = new Map<number, Promise<BuildRecord[]>>();

  constructor(
    private gh: GitHub,
    private cache: Cache,
  ) {}

  /** The run's store/submit artifacts as GitHub lists them now (expired ones included, deleted ones gone). */
  async artifacts(runId: number): Promise<GhArtifact[]> {
    const { artifacts } = await this.gh.get<{ artifacts: GhArtifact[] }>(`${REPO_PATH}/actions/runs/${runId}/artifacts?per_page=50`);
    return artifacts.filter((a) => a.name.startsWith("store-") || a.name.startsWith("submit-"));
  }

  /** Live artifacts' records, plus cached records of artifacts GitHub has since deleted (history outlives binaries). */
  async forRun(runId: number): Promise<BuildRecord[]> {
    const live = await this.artifacts(runId);
    // One artifact at a time: record reads share the process that serves approvals.
    const lists: BuildRecord[][] = [];
    for (const a of live) lists.push(await this.forArtifact(runId, a));
    const liveIds = new Set(live.map((a) => a.id));
    const gone = this.cache.recordsForRun(runId).filter((r) => !liveIds.has(r.artifactId));
    return [...lists.flat(), ...gone];
  }

  private forArtifact(runId: number, artifact: GhArtifact): Promise<BuildRecord[]> {
    const cached = this.cache.records(artifact.id);
    if (cached) return Promise.resolve(cached);
    if (artifact.expired) return Promise.resolve([]);
    let job = this.inflight.get(artifact.id);
    if (!job) {
      job = this.read(runId, artifact).finally(() => this.inflight.delete(artifact.id));
      this.inflight.set(artifact.id, job);
    }
    return job;
  }

  private async read(runId: number, artifact: GhArtifact): Promise<BuildRecord[]> {
    const read = await this.gh.rangeReader(`${REPO_PATH}/actions/artifacts/${artifact.id}/zip`);
    if (!read) return [];
    const entries = (await listEntries(read, artifact.size_in_bytes)).filter((e) => e.name.endsWith(".json") && e.size <= MAX_ENTRY_BYTES && e.compressedSize <= MAX_ENTRY_BYTES);
    const records: BuildRecord[] = [];
    for (const entry of entries) {
      // A failed read throws (and nothing is cached); only content that isn't a build record is skipped.
      const text = new TextDecoder().decode(await readEntry(read, entry));
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        continue;
      }
      const record = parseRecord(json, artifact);
      if (record) records.push(record);
    }
    this.cache.saveRecords(artifact.id, runId, records);
    return records;
  }
}
