import type { TargetKey, WorkflowKind } from "./targets";

/** The API's JSON shapes, shared by the Bun server and the React UI. */

export interface Actor {
  login: string;
  avatarUrl: string;
}

export interface RunSummary {
  id: number;
  workflow: WorkflowKind;
  title: string;
  status: string;
  conclusion: string | null;
  branch: string;
  sha: string;
  commitMessage: string;
  actor: Actor | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  url: string;
  attempt: number;
  /** Parsed from the run name. Empty for runs from before the run-name existed. */
  targets: TargetKey[];
  /** store-builds: whether the run submits. submit-store-build: always true. Null when unknown. */
  submit: boolean | null;
  /** submit-store-build: the store-builds run whose binary it ships. */
  sourceRunId: number | null;
}

export interface JobStep {
  number: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  url: string;
  runner: string | null;
  labels: string[];
  steps: JobStep[];
  targets: TargetKey[];
}

export interface PendingDeployment {
  environmentId: number;
  environment: string;
  waitTimer: number;
  waitTimerStartedAt: string | null;
  canApprove: boolean;
  reviewers: string[];
}

export interface Approval {
  state: string;
  comment: string;
  user: string;
  environments: string[];
}

export interface Artifact {
  id: number;
  name: string;
  sizeBytes: number;
  expired: boolean;
  createdAt: string | null;
  expiresAt: string | null;
}

export interface RunDetail {
  run: RunSummary;
  jobs: Job[];
  pending: PendingDeployment[];
  approvals: Approval[];
  artifacts: Artifact[];
}

export interface Session {
  csrf: string;
  repo: string;
  githubTokenSet: boolean;
}

export interface CredentialStatus {
  id: string;
  label: string;
  purpose: string;
  set: boolean;
  source: "keychain" | "env" | null;
  ok: boolean | null;
  detail: string;
  expiresAt: string | null;
}

export interface RateLimit {
  remaining: number;
  limit: number;
  resetAt: string;
}

export interface SettingsStatus {
  credentials: CredentialStatus[];
  rateLimit: RateLimit | null;
}

export interface DispatchResult {
  runId: number;
  url: string;
}

export interface ApiError {
  error: string;
}
