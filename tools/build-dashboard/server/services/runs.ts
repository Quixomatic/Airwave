import { DEPLOY_REF, ENVIRONMENT, JOB_TARGETS, RUNS_PER_WORKFLOW, SUBMITTABLE, WORKFLOWS, isTargetKey, type TargetKey, type WorkflowKind } from "../../shared/targets";
import type { Approval, Artifact, ChangeSet, DispatchResult, Job, PendingDeployment, RunDetail, RunResults, RunSummary } from "../../shared/types";
import { GitHubError, REPO_PATH, type GitHub } from "../github";
import { parseRunName } from "../run-name";
import type { RecordsService } from "./records";

// ── GitHub response shapes (only the fields we read) ──────────────────────────
interface GhRun {
  id: number;
  name: string;
  display_title: string;
  path: string;
  status: string;
  conclusion: string | null;
  head_branch: string;
  head_sha: string;
  head_commit: { message: string } | null;
  actor: { login: string; avatar_url: string } | null;
  triggering_actor?: { login: string; avatar_url: string } | null;
  created_at: string;
  updated_at: string;
  run_started_at: string | null;
  html_url: string;
  run_attempt: number;
}
interface GhJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string;
  runner_name: string | null;
  labels: string[];
  steps?: { number: number; name: string; status: string; conclusion: string | null; started_at: string | null; completed_at: string | null }[];
}
interface GhPending {
  environment: { id: number; name: string };
  wait_timer: number;
  wait_timer_started_at: string | null;
  current_user_can_approve: boolean;
  reviewers: { type: string; reviewer: { login?: string; name?: string } }[];
}
interface GhApproval {
  state: string;
  comment: string;
  user: { login: string };
  environments: { name: string }[];
}
interface GhArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  created_at: string | null;
  expires_at: string | null;
  workflow_run?: { id: number } | null;
}

/** Which store workflow a run belongs to, or null for any other workflow. GitHub may suffix the path with @ref. */
export function storeWorkflowOf(path: string): WorkflowKind | null {
  const file = path.replace(/@.*$/, "").split("/").pop();
  if (file === WORKFLOWS.build) return "build";
  if (file === WORKFLOWS.submit) return "submit";
  return null;
}
const REJECTED_WAIT_MS = 1500;

const workflowOf = (run: GhRun): WorkflowKind => storeWorkflowOf(run.path) ?? "build";

export function toRunSummary(run: GhRun): RunSummary {
  const parsed = parseRunName(run.display_title);
  const actor = run.triggering_actor ?? run.actor;
  return {
    id: run.id,
    workflow: workflowOf(run),
    title: run.display_title,
    status: run.status,
    conclusion: run.conclusion,
    branch: run.head_branch,
    sha: run.head_sha,
    commitMessage: run.head_commit?.message.split("\n")[0] ?? "",
    actor: actor ? { login: actor.login, avatarUrl: actor.avatar_url } : null,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    startedAt: run.run_started_at,
    url: run.html_url,
    attempt: run.run_attempt,
    ...parsed,
    // A submit-store-build run always ships, even when its title predates the run-name.
    submit: workflowOf(run) === "submit" ? true : parsed.submit,
    rejected: false,
  };
}

function jobTargets(job: GhJob): TargetKey[] {
  const direct = JOB_TARGETS[job.name];
  if (direct) return direct;
  const target = /^Submit (\w+) from run/.exec(job.name)?.[1];
  return target && isTargetKey(target) ? [target] : [];
}

export function toJob(job: GhJob): Job {
  return {
    id: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion,
    startedAt: job.started_at,
    completedAt: job.completed_at,
    url: job.html_url,
    runner: job.runner_name,
    labels: job.labels,
    steps: (job.steps ?? []).map((s) => ({
      number: s.number,
      name: s.name,
      status: s.status,
      conclusion: s.conclusion,
      startedAt: s.started_at,
      completedAt: s.completed_at,
    })),
    targets: jobTargets(job),
  };
}

const toPending = (p: GhPending): PendingDeployment => ({
  environmentId: p.environment.id,
  environment: p.environment.name,
  waitTimer: p.wait_timer,
  waitTimerStartedAt: p.wait_timer_started_at,
  canApprove: p.current_user_can_approve,
  reviewers: p.reviewers.map((r) => r.reviewer.login ?? r.reviewer.name ?? r.type),
});

const toArtifact = (a: GhArtifact): Artifact => ({
  id: a.id,
  name: a.name,
  sizeBytes: a.size_in_bytes,
  expired: a.expired,
  createdAt: a.created_at,
  expiresAt: a.expires_at,
});

interface GhCompare {
  total_commits: number;
  commits: { sha: string; commit: { message: string; author: { name: string } | null }; author: { login: string } | null }[];
}

export class RunsService {
  constructor(
    private gh: GitHub,
    private records?: RecordsService,
  ) {}

  /** Both workflows' recent runs, newest first. */
  async list(perWorkflow = RUNS_PER_WORKFLOW): Promise<RunSummary[]> {
    const lists = await Promise.all(
      (Object.keys(WORKFLOWS) as WorkflowKind[]).map((kind) =>
        this.gh
          .get<{ workflow_runs: GhRun[] }>(`${REPO_PATH}/actions/workflows/${WORKFLOWS[kind]}/runs?per_page=${perWorkflow}`)
          .then((r) => r.workflow_runs)
          .catch((e: unknown) => {
            // A workflow that isn't on the default branch yet has no runs endpoint.
            if (e instanceof GitHubError && e.status === 404) return [] as GhRun[];
            throw e;
          }),
      ),
    );
    const runs = lists
      .flat()
      .map(toRunSummary)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // A rejected run ends as a plain failure; its approvals say why. A finished run's answer never changes, so it's
    // remembered, and a new look-up gets at most REJECTED_WAIT_MS so it can't hold back the list (and its waiting runs).
    const failed = runs.filter((r) => r.status === "completed" && r.conclusion === "failure");
    await Promise.race([
      Promise.all(
        failed.map(async (r) => {
          const known = this.rejectedRuns.get(r.id);
          if (known !== undefined) return;
          try {
            this.rejectedRuns.set(r.id, await this.wasRejected(r.id));
          } catch {
            /* try again on the next poll */
          }
        }),
      ),
      new Promise((resolve) => setTimeout(resolve, REJECTED_WAIT_MS)),
    ]);
    for (const r of failed) r.rejected = this.rejectedRuns.get(r.id) ?? false;
    return runs;
  }

  private rejectedRuns = new Map<number, boolean>();

  private async wasRejected(runId: number): Promise<boolean> {
    const approvals = await this.gh.get<GhApproval[]>(`${REPO_PATH}/actions/runs/${runId}/approvals`);
    return approvals.some((a) => a.state === "rejected");
  }

  /** Loads a run and refuses anything outside the two store workflows, so run actions can't reach other CI. */
  private async storeRun(runId: number): Promise<GhRun> {
    const run = await this.gh.get<GhRun>(`${REPO_PATH}/actions/runs/${runId}`);
    if (!storeWorkflowOf(run.path)) throw new GitHubError(404, "Not a store-builds or submit-store-build run");
    return run;
  }

  /** Pages back through store-builds runs (newest first, up to 500) until one matches. */
  private async findBuild(match: (r: RunSummary) => boolean): Promise<RunSummary | undefined> {
    for (let page = 1; page <= 5; page++) {
      const { workflow_runs } = await this.gh.get<{ workflow_runs: GhRun[] }>(
        `${REPO_PATH}/actions/workflows/${WORKFLOWS.build}/runs?per_page=100&page=${page}`,
      );
      const found = workflow_runs.map(toRunSummary).find(match);
      if (found || workflow_runs.length < 100) return found;
    }
    return undefined;
  }

  /** True for runs of the two store workflows (used to keep record reads inside that boundary). */
  async isStoreRun(runId: number): Promise<boolean> {
    try {
      await this.storeRun(runId);
      return true;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return false;
      throw e;
    }
  }

  async get(runId: number): Promise<RunDetail> {
    const ghRun = await this.storeRun(runId);
    const run = toRunSummary(ghRun);
    const [jobs, pending, approvals, artifacts] = await Promise.all([
      this.gh.get<{ jobs: GhJob[] }>(`${REPO_PATH}/actions/runs/${runId}/jobs?filter=latest&per_page=50`).then((r) => r.jobs.map(toJob)),
      ghRun.status === "waiting"
        ? this.gh.get<GhPending[]>(`${REPO_PATH}/actions/runs/${runId}/pending_deployments`).then((r) => r.map(toPending))
        : Promise.resolve([]),
      this.gh.get<GhApproval[]>(`${REPO_PATH}/actions/runs/${runId}/approvals`).then((r) =>
        r.map((a): Approval => ({ state: a.state, comment: a.comment, user: a.user.login, environments: a.environments.map((e) => e.name) })),
      ),
      this.gh
        .get<{ artifacts: GhArtifact[] }>(`${REPO_PATH}/actions/runs/${runId}/artifacts?per_page=50`)
        .then((r) => r.artifacts.map(toArtifact)),
    ]);
    run.rejected = run.status === "completed" && run.conclusion === "failure" && approvals.some((a) => a.state === "rejected");
    return { run, jobs, pending, approvals, artifacts };
  }

  /** The run's jobs, reduced to what a target's outcome needs. */
  async jobResults(runId: number): Promise<RunResults["jobs"]> {
    const { jobs } = await this.gh.get<{ jobs: GhJob[] }>(`${REPO_PATH}/actions/runs/${runId}/jobs?filter=latest&per_page=50`);
    return jobs.map(toJob).map(({ name, status, conclusion, targets }) => ({ name, status, conclusion, targets }));
  }

  /** Starts store-builds.yml on main. return_run_details gives back the new run's id directly. */
  async dispatchBuild(input: { targets: TargetKey[]; submit: boolean }): Promise<DispatchResult> {
    const inputs: Record<string, string> = { submit: String(input.submit) };
    for (const t of input.targets) inputs[t] = "true";
    const res = await this.gh.send<{ workflow_run_id: number; html_url: string }>(
      "POST",
      `${REPO_PATH}/actions/workflows/${WORKFLOWS.build}/dispatches`,
      { ref: DEPLOY_REF, inputs, return_run_details: true },
    );
    if (!res?.workflow_run_id) throw new GitHubError(502, "GitHub did not return the new run's id");
    return { runId: res.workflow_run_id, url: res.html_url };
  }

  /**
   * Ships a binary an earlier store-builds run produced, via submit-store-build.yml (which waits for store-release
   * approval too). Checks first that the run is a finished store-builds run whose artifacts still hold that target.
   */
  async submitBuild(sourceRunId: number, target: TargetKey): Promise<DispatchResult> {
    if (!SUBMITTABLE.includes(target)) throw new GitHubError(422, `${target} can't be submitted automatically`);
    const source = await this.storeRun(sourceRunId);
    if (storeWorkflowOf(source.path) !== "build") throw new GitHubError(422, "Only store-builds runs hold binaries to submit");
    if (source.status !== "completed") throw new GitHubError(409, "The run hasn't finished yet");
    if (this.records) {
      // Records may come from the cache, so check the binary against GitHub's current artifact list.
      const [records, artifacts] = await Promise.all([this.records.forRun(sourceRunId), this.records.artifacts(sourceRunId)]);
      const available = new Set(artifacts.filter((a) => !a.expired).map((a) => a.id));
      if (!records.some((r) => r.target === target && r.artifactName.startsWith("store-") && available.has(r.artifactId))) {
        throw new GitHubError(409, `Run ${sourceRunId} has no ${target} binary that hasn't expired`);
      }
    }
    const res = await this.gh.send<{ workflow_run_id: number; html_url: string }>(
      "POST",
      `${REPO_PATH}/actions/workflows/${WORKFLOWS.submit}/dispatches`,
      { ref: DEPLOY_REF, inputs: { run_id: String(sourceRunId), target }, return_run_details: true },
    );
    if (!res?.workflow_run_id) throw new GitHubError(502, "GitHub did not return the new run's id");
    return { runId: res.workflow_run_id, url: res.html_url };
  }

  /** What changed since the previous finished store-builds run that built any of the same targets. */
  async changes(runId: number): Promise<ChangeSet> {
    const run = toRunSummary(await this.storeRun(runId));
    if (run.workflow !== "build") return { baseRunId: null, baseSha: null, commits: [], total: 0 };
    const previous = await this.findBuild(
      (r) =>
        r.id !== run.id &&
        r.createdAt < run.createdAt &&
        r.conclusion === "success" &&
        (run.targets.length === 0 || r.targets.some((t) => run.targets.includes(t))),
    );
    if (!previous) return { baseRunId: null, baseSha: null, commits: [], total: 0 };
    if (previous.sha === run.sha) return { baseRunId: previous.id, baseSha: previous.sha, commits: [], total: 0 };
    const cmp = await this.gh.get<GhCompare>(`${REPO_PATH}/compare/${previous.sha}...${run.sha}`);
    return {
      baseRunId: previous.id,
      baseSha: previous.sha,
      total: cmp.total_commits,
      commits: cmp.commits
        .slice(-50)
        .reverse()
        .map((c) => ({ sha: c.sha, message: c.commit.message.split("\n")[0] ?? "", author: c.author?.login ?? c.commit.author?.name ?? null })),
    };
  }

  /** Approves or rejects every store-release deployment this run is waiting on that the token's user may review. */
  async review(runId: number, state: "approved" | "rejected", comment: string): Promise<void> {
    await this.storeRun(runId);
    const pending = await this.gh.get<GhPending[]>(`${REPO_PATH}/actions/runs/${runId}/pending_deployments`);
    const ids = pending.filter((p) => p.current_user_can_approve && p.environment.name === ENVIRONMENT).map((p) => p.environment.id);
    if (ids.length === 0) throw new GitHubError(409, `Nothing to review: this run isn't waiting on ${ENVIRONMENT} for you`);
    await this.gh.send("POST", `${REPO_PATH}/actions/runs/${runId}/pending_deployments`, { environment_ids: ids, state, comment });
  }

  async cancel(runId: number): Promise<void> {
    await this.storeRun(runId);
    await this.gh.send("POST", `${REPO_PATH}/actions/runs/${runId}/cancel`);
  }

  async rerunFailed(runId: number): Promise<void> {
    await this.storeRun(runId);
    await this.gh.send("POST", `${REPO_PATH}/actions/runs/${runId}/rerun-failed-jobs`);
  }

  /** A finished job's log as plain text. GitHub serves no log for a running job (404), so that returns null. */
  async jobLog(jobId: number): Promise<string | null> {
    const res = await this.gh.redirected(`${REPO_PATH}/actions/jobs/${jobId}/logs`);
    return res ? res.text() : null;
  }

  async artifact(artifactId: number): Promise<{ name: string; response: Response } | null> {
    const meta = await this.gh.get<GhArtifact>(`${REPO_PATH}/actions/artifacts/${artifactId}`);
    if (meta.expired) return null;
    if (meta.workflow_run) await this.storeRun(meta.workflow_run.id);
    const response = await this.gh.redirected(`${REPO_PATH}/actions/artifacts/${artifactId}/zip`);
    return response ? { name: meta.name, response } : null;
  }
}
