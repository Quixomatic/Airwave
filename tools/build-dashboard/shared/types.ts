import type { ApplePlatform, StoreAppId } from "./stores";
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
  /** The store-release reviewer rejected the run (it ends as a failure, but nothing ran). */
  rejected: boolean;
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

/** One target's <target>.json record from a store-builds (or submit-store-build) artifact. */
export interface BuildRecord {
  target: TargetKey;
  app: string;
  platform: string;
  profile: string;
  version: string;
  buildNumber: number | null;
  sha: string;
  file: string;
  sizeBytes: number | null;
  buildMinutes: number | null;
  /** "not requested", "failed", or where it went (e.g. "TestFlight (altool)"). */
  submit: string;
  validation: string | null;
  artifactId: number;
  artifactName: string;
}

/** What the Builds list needs per settled run to show each target's outcome. */
export interface RunResults {
  records: BuildRecord[];
  jobs: Pick<Job, "name" | "status" | "conclusion" | "targets">[];
  /** Artifacts whose binaries can still be downloaded (and so submitted). */
  liveArtifactIds: number[];
}

export interface ChangeCommit {
  sha: string;
  message: string;
  author: string | null;
}

/** Commits between the previous store-builds run that built one of the same targets and this one. */
export interface ChangeSet {
  baseRunId: number | null;
  baseSha: string | null;
  commits: ChangeCommit[];
  total: number;
}

/** One App Store Connect build (TestFlight). */
export interface TestFlightBuild {
  appId: StoreAppId;
  platform: ApplePlatform;
  version: string;
  buildNumber: string;
  uploadedAt: string | null;
  /** PROCESSING | FAILED | INVALID | VALID */
  processingState: string;
  internalState: string | null;
  externalState: string | null;
  expired: boolean;
  /** The store-builds run that produced it, when a cached build record matches. */
  runId: number | null;
}

export interface PlayRelease {
  appId: StoreAppId;
  packageName: string;
  track: string;
  name: string;
  versionCodes: number[];
  /** DRAFT, IN_REVIEW, APPROVED_NOT_PUBLISHED, NOT_APPROVED, PUBLISHED, … */
  state: string;
  runIds: number[];
}

export interface EasSubmission {
  appId: StoreAppId;
  id: string;
  platform: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
  androidTrack: string | null;
  androidReleaseStatus: string | null;
}

export interface EasVersion {
  appId: StoreAppId;
  platform: "IOS" | "ANDROID";
  applicationIdentifier: string;
  storeVersion: string | null;
  buildVersion: string | null;
}

/** Each source reports separately, so one missing credential or outage doesn't hide the others. */
export interface SourceResult<T> {
  ok: boolean;
  /** Why there's no data: "not-configured" or an error message. */
  error: string | null;
  items: T[];
  /** Data is shown but stale or rate-limited (e.g. Google Play's quota), with why. */
  note?: string | null;
  /** When the items were last fetched from the store. */
  asOf?: string | null;
}

export interface StoreStatus {
  testflight: SourceResult<TestFlightBuild>;
  play: SourceResult<PlayRelease>;
  eas: SourceResult<EasSubmission>;
  easVersions: SourceResult<EasVersion>;
  /** app.json "version" per app on main. */
  appVersions: Record<string, string | null>;
  fetchedAt: string;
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
  /** The Play key file found in this checkout, offered for one-click import. */
  playKeyFile: string | null;
}

export interface DispatchResult {
  runId: number;
  url: string;
}

export interface ApiError {
  error: string;
}
