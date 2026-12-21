import { describe, expect, test } from "bun:test";

import { needsSubmit, onlySubmitsFailed, runOutcome, submitHistoryFrom, type JobResult } from "../shared/outcome";
import type { TargetKey } from "../shared/targets";
import type { BuildRecord, RunSummary } from "../shared/types";

const ALL: TargetKey[] = ["android_phone", "ios_phone", "android_tv", "fire_tv", "ipad", "apple_tv"];

function run(over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: 50806712971, workflow: "build", title: "", status: "completed", conclusion: "failure", branch: "main", sha: "abc", commitMessage: "",
    actor: null, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T11:00:00Z", startedAt: null, url: "", attempt: 1,
    targets: ALL, submit: true, sourceRunId: null, rejected: false, ...over,
  };
}

function record(target: TargetKey, submit: string, artifactName = `store-${target}`): BuildRecord {
  return {
    target, app: "tv-native", platform: "ios", profile: "production", version: "0.17.16", buildNumber: 52, sha: "abc", file: `${target}.ipa`,
    sizeBytes: 1, buildMinutes: 20, submit, validation: null, artifactId: target.length, artifactName,
  };
}

const job = (name: string, targets: TargetKey[], conclusion: string | null, status = "completed"): JobResult => ({ name, targets, status, conclusion });

/** Run 50806712971: everything built and shipped except iPad, whose altool upload failed (second target of its job). */
const sixJobs = [
  job("Android phone", ["android_phone"], "success"),
  job("iOS phone", ["ios_phone"], "success"),
  job("Android TV", ["android_tv"], "success"),
  job("Fire TV", ["fire_tv"], "success"),
  job("Apple TV, then iPad", ["apple_tv", "ipad"], "failure"),
];
const sixRecords = [
  record("android_phone", "Google Play internal track (draft)"),
  record("ios_phone", "TestFlight (eas submit)"),
  record("android_tv", "Google Play internal track (draft)"),
  record("fire_tv", "manual (Amazon Appstore)"),
  record("apple_tv", "TestFlight (altool)"),
  record("ipad", "failed"),
];

const kinds = (o: ReturnType<typeof runOutcome>) => Object.fromEntries(o.targets.map((t) => [t.target, t.kind]));

describe("runOutcome", () => {
  test("a failed run with one failed submit is partial 5/6", () => {
    const o = runOutcome(run(), sixJobs, sixRecords);
    expect(o).toMatchObject({ succeeded: 5, total: 6, partial: true });
    expect(kinds(o)).toEqual({
      android_phone: "submitted", ios_phone: "submitted", android_tv: "submitted", fire_tv: "built", ipad: "submit-failed", apple_tv: "submitted",
    });
    expect(o.targets.filter(needsSubmit).map((t) => t.target)).toEqual(["ipad"]);
  });

  test("a later successful submit-store-build run resolves the failed submit", () => {
    const later = run({ id: 50816484635, workflow: "submit", conclusion: "success", targets: ["ipad"], sourceRunId: 50806712971, createdAt: "2026-12-20T12:00:00Z" });
    const failedRetry = run({ id: 1, workflow: "submit", conclusion: "failure", targets: ["ipad"], sourceRunId: 50806712971 });
    const other = run({ id: 2, workflow: "submit", conclusion: "success", targets: ["ipad"], sourceRunId: 99 });
    const o = runOutcome(run(), sixJobs, [...sixRecords, record("ipad", "TestFlight (altool)", "submit-ipad")], [failedRetry, other, later]);
    const ipad = o.targets.find((t) => t.target === "ipad");
    expect(ipad).toMatchObject({ kind: "submit-failed", submittedIn: 50816484635 });
    expect(ipad?.record?.artifactName).toBe("store-ipad");
    expect(o.targets.filter(needsSubmit)).toEqual([]);
    expect(o).toMatchObject({ succeeded: 5, partial: true });
  });

  test("a target whose build failed has no record; the next target in that job never ran", () => {
    const o = runOutcome(run({ targets: ["apple_tv", "ipad"] }), [job("Apple TV, then iPad", ["apple_tv", "ipad"], "failure")], []);
    expect(kinds(o)).toEqual({ apple_tv: "build-failed", ipad: "not-built" });
    expect(o).toMatchObject({ succeeded: 0, partial: false });
  });

  test("a failed submit of the first target stops the second", () => {
    const o = runOutcome(run({ targets: ["apple_tv", "ipad"] }), [job("Apple TV, then iPad", ["apple_tv", "ipad"], "failure")], [record("apple_tv", "failed")]);
    expect(kinds(o)).toEqual({ apple_tv: "submit-failed", ipad: "not-built" });
  });

  test("the second target's build failing leaves the first one shipped", () => {
    const o = runOutcome(run({ targets: ["apple_tv", "ipad"] }), [job("Apple TV, then iPad", ["apple_tv", "ipad"], "failure")], [record("apple_tv", "TestFlight (altool)")]);
    expect(kinds(o)).toEqual({ apple_tv: "submitted", ipad: "build-failed" });
    expect(o).toMatchObject({ succeeded: 1, total: 2, partial: true });
  });

  test("a build-only run that succeeded is built, not partial", () => {
    const o = runOutcome(run({ submit: false, conclusion: "success", targets: ["android_tv"] }), [job("Android TV", ["android_tv"], "success")], [record("android_tv", "not requested")]);
    expect(kinds(o)).toEqual({ android_tv: "built" });
    expect(o.partial).toBe(false);
  });

  test("runs from before build records use the job results", () => {
    const o = runOutcome(run({ targets: ["ios_phone", "fire_tv"] }), [job("iOS phone", ["ios_phone"], "success"), job("Fire TV", ["fire_tv"], "failure")], []);
    expect(kinds(o)).toEqual({ ios_phone: "submitted", fire_tv: "build-failed" });
    expect(o.partial).toBe(true);
  });

  test("rejected, cancelled and running runs are never partial", () => {
    const jobs = [job("iOS phone", ["ios_phone"], "failure"), job("Fire TV", ["fire_tv"], "success")];
    const recs = [record("fire_tv", "manual (Amazon Appstore)")];
    const targets: TargetKey[] = ["ios_phone", "fire_tv"];
    expect(runOutcome(run({ targets, rejected: true }), jobs, []).partial).toBe(false);
    expect(kinds(runOutcome(run({ targets, rejected: true }), jobs, []))).toEqual({ ios_phone: "not-built", fire_tv: "not-built" });
    expect(runOutcome(run({ targets, conclusion: "cancelled" }), [job("iOS phone", ["ios_phone"], "cancelled"), job("Fire TV", ["fire_tv"], "success")], recs).partial).toBe(false);
    const live = runOutcome(run({ targets, status: "in_progress", conclusion: null }), [job("iOS phone", ["ios_phone"], null, "in_progress"), job("Fire TV", ["fire_tv"], "success")], recs);
    expect(kinds(live)).toEqual({ ios_phone: "in-progress", fire_tv: "built" });
    expect(live.partial).toBe(false);
  });

  test("targets come from jobs and records when the run name has none", () => {
    const o = runOutcome(run({ targets: [] }), [job("Apple TV, then iPad", ["apple_tv", "ipad"], "failure")], [record("apple_tv", "TestFlight (altool)"), record("ipad", "failed")]);
    expect(kinds(o)).toEqual({ apple_tv: "submitted", ipad: "submit-failed" });
  });

  test("onlySubmitsFailed: true only when every failed target was built and only its upload failed", () => {
    expect(onlySubmitsFailed(runOutcome(run(), sixJobs, sixRecords))).toBe(true);
    const twoJob = [job("Apple TV, then iPad", ["apple_tv", "ipad"] as TargetKey[], "failure")];
    // Apple TV's submit failed, so iPad never built: re-running is the only way to get iPad.
    expect(onlySubmitsFailed(runOutcome(run({ targets: ["apple_tv", "ipad"] }), twoJob, [record("apple_tv", "failed")]))).toBe(false);
    expect(onlySubmitsFailed(runOutcome(run({ targets: ["apple_tv", "ipad"] }), twoJob, [record("apple_tv", "TestFlight (altool)")]))).toBe(false);
    expect(onlySubmitsFailed(runOutcome(run({ conclusion: "success" }), sixJobs, sixRecords.map((r) => ({ ...r, submit: "TestFlight (altool)" }))))).toBe(false);
  });

  test("a build-only Apple target whose validation failed stops its job; the next target is not built", () => {
    const twoJob = [job("Apple TV, then iPad", ["apple_tv", "ipad"] as TargetKey[], "failure")];
    const r = run({ targets: ["apple_tv", "ipad"], submit: false });
    expect(kinds(runOutcome(r, twoJob, [record("apple_tv", "not requested")]))).toEqual({ apple_tv: "validation-failed", ipad: "not-built" });
    const validated = { ...record("apple_tv", "not requested"), validation: "App Store Connect validation passed" };
    expect(kinds(runOutcome(r, twoJob, [validated]))).toEqual({ apple_tv: "built", ipad: "build-failed" });
    // A job that succeeded proves validation passed, even for records written before the field existed.
    expect(kinds(runOutcome({ ...r, targets: ["apple_tv"], conclusion: "success" }, [job("Apple TV", ["apple_tv"], "success")], [record("apple_tv", "not requested")]))).toEqual({ apple_tv: "built" });
  });

  test("a failed submit older than the listed submit runs isn't offered for retry", () => {
    const submits = Array.from({ length: 30 }, (_, i) => run({ id: 100 + i, workflow: "submit", conclusion: "success", targets: ["ios_phone"], sourceRunId: 1, createdAt: `2026-12-21T${String(i % 24).padStart(2, "0")}:00:00Z` }));
    const from = submitHistoryFrom([run(), ...submits]);
    expect(from).toBe("2026-12-21T00:00:00Z");
    expect(submitHistoryFrom(submits.slice(1))).toBeNull();
    const o = runOutcome(run(), sixJobs, sixRecords, submits, from);
    const ipad = o.targets.find((x) => x.target === "ipad")!;
    expect(ipad).toMatchObject({ kind: "submit-failed", laterUnknown: true });
    expect(needsSubmit(ipad)).toBe(false);
    expect(runOutcome(run({ createdAt: "2026-12-22T00:00:00Z" }), sixJobs, sixRecords, submits, from).targets.filter(needsSubmit)).toHaveLength(1);
  });
});
