import { displayState } from "./status";
import type { TargetKey } from "./targets";
import type { BuildRecord, Job, RunSummary } from "./types";

/** How one target of a store-builds run ended. */
export type TargetOutcomeKind =
  /** Built and shipped by this run. */
  | "submitted"
  /** Built; nothing to submit (build-only run, or Fire TV's manual upload). */
  | "built"
  /** Built, but the run's submit step failed. The binary can still be shipped with submit-store-build. */
  | "submit-failed"
  /** The build itself failed. */
  | "build-failed"
  /** Never started: an earlier target in the same job failed, the plan failed, or the run was rejected. */
  | "not-built"
  | "cancelled"
  | "in-progress";

export interface TargetOutcome {
  target: TargetKey;
  kind: TargetOutcomeKind;
  /** The store-builds record of this target, when the build got far enough to write one. */
  record: BuildRecord | null;
  /** A later submit-store-build run that shipped this binary. */
  submittedIn: number | null;
}

export interface RunOutcome {
  targets: TargetOutcome[];
  /** Targets that ended as this run intended (built, and submitted when it submits). */
  succeeded: number;
  total: number;
  /** The run failed, yet some targets succeeded. */
  partial: boolean;
}

/** The slice of a job the outcome needs (the Builds list gets these instead of full jobs). */
export type JobResult = Pick<Job, "name" | "status" | "conclusion" | "targets">;

/** A record's "submit" field holds a destination only after a submit step succeeded. */
export const submittedTo = (submit: string): string | null => (!submit || submit === "not requested" || submit === "failed" ? null : submit);

const OK: TargetOutcomeKind[] = ["submitted", "built"];

export const isTargetOk = (o: Pick<TargetOutcome, "kind">) => OK.includes(o.kind);

/** Needs a submit-store-build run to reach its store. */
export const needsSubmit = (o: TargetOutcome) => o.kind === "submit-failed" && o.submittedIn === null;

/**
 * Every target that didn't make it was built and only failed to upload. Re-running the failed jobs would rebuild them
 * (and any target sharing their job) with new build numbers, when Submit can ship the existing binaries.
 */
export const onlySubmitsFailed = (o: RunOutcome): boolean => {
  const failed = o.targets.filter((t) => !isTargetOk(t));
  return failed.length > 0 && failed.every((t) => t.kind === "submit-failed");
};

/**
 * Per-target outcomes of a store-builds run, from its <target>.json records (written once a build succeeds, with
 * `submit` set to "failed" until the submit step finishes) and its jobs' results. One job can build two targets in
 * order ("Apple TV, then iPad"), and its script stops at the first failure, so later targets in that job never ran.
 * `submitRuns` are submit-store-build runs, used to mark failed (or never requested) submits as shipped later.
 */
export function runOutcome(run: RunSummary, jobs: JobResult[], records: BuildRecord[], submitRuns: RunSummary[] = []): RunOutcome {
  const built = records.filter((r) => r.artifactName.startsWith("store-"));
  const targets = run.targets.length
    ? run.targets
    : [...new Set([...jobs.flatMap((j) => j.targets), ...built.map((r) => r.target)])];
  const outcomes: TargetOutcome[] = targets.map((target) => {
    const record = built.find((r) => r.target === target) ?? null;
    const later = submitRuns.find((s) => s.workflow === "submit" && s.sourceRunId === run.id && s.targets.includes(target) && displayState(s) === "succeeded");
    return { target, kind: kindOf(run, target, built, jobs), record, submittedIn: later && record ? later.id : null };
  });
  const succeeded = outcomes.filter(isTargetOk).length;
  const failed = run.status === "completed" && run.conclusion === "failure" && !run.rejected;
  return { targets: outcomes, succeeded, total: outcomes.length, partial: failed && succeeded > 0 && succeeded < outcomes.length };
}

function kindOf(run: RunSummary, target: TargetKey, built: BuildRecord[], jobs: JobResult[]): TargetOutcomeKind {
  const record = built.find((r) => r.target === target);
  if (record) {
    if (record.submit === "failed") return "submit-failed";
    const to = submittedTo(record.submit);
    // Fire TV's "submit" only records that the upload to Amazon is manual.
    return to && !to.startsWith("manual") ? "submitted" : "built";
  }
  if (run.rejected) return "not-built";
  const job = jobs.find((j) => j.targets.includes(target));
  if (!job) return run.status !== "completed" ? "in-progress" : run.conclusion === "cancelled" ? "cancelled" : "not-built";
  if (job.status !== "completed") return run.status === "completed" ? "cancelled" : "in-progress";
  switch (job.conclusion) {
    // Runs from before build records existed: the job's result is all there is.
    case "success":
      return run.submit === true && target !== "fire_tv" ? "submitted" : "built";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "not-built";
  }
  // The job failed. It failed at this target only if every target before it in the job got through.
  const before = job.targets.slice(0, job.targets.indexOf(target));
  const reached = before.every((t) => {
    const r = built.find((b) => b.target === t);
    return r !== undefined && r.submit !== "failed";
  });
  return reached ? "build-failed" : "not-built";
}
