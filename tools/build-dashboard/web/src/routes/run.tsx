import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@airwave/ui/components/alert-dialog";
import { Button, buttonVariants } from "@airwave/ui/components/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@airwave/ui/components/collapsible";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { Skeleton } from "@airwave/ui/components/skeleton";
import { Textarea } from "@airwave/ui/components/textarea";
import { Link, useParams } from "@tanstack/react-router";
import { isTargetOk, needsSubmit, onlySubmitsFailed, runOutcome, submitHistoryFrom, submittedTo, type RunOutcome } from "@shared/outcome";
import { displayState, isActive } from "@shared/status";
import { ENVIRONMENT, SUBMITTABLE, TARGETS } from "@shared/targets";
import type { Artifact, Job, RunDetail } from "@shared/types";
import { ArrowLeftIcon, ChevronDownIcon, DownloadIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BrandIcon } from "@/components/brand-icon";
import { PageHeader } from "@/components/layout";
import { LogViewer } from "@/components/log-viewer";
import { StatusBadge, StatusDot, runBadge } from "@/components/status-badge";
import { SubmitBuildDialog, type SubmitRequest } from "@/components/submit-build-dialog";
import { storeName } from "@/components/target-outcome";
import { TargetIcons, targetLabels } from "@/components/target-icons";
import { BuildRecordsCard } from "@/components/build-records";
import { ChangesCard } from "@/components/changes-card";
import { useJobLog, useReview, useRun, useRunAction, useRunRecords, useRuns } from "@/hooks/queries";
import { artifactDownloadUrl } from "@/lib/api";
import { bytes, duration, relativeTime, shortSha, versionLabel } from "@/lib/format";

export function RunPage() {
  const { runId } = useParams({ from: "/runs/$runId" });
  const id = Number(runId);
  const detail = useRun(id);

  if (detail.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </div>
    );
  }
  if (detail.isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <BackLink />
        <p className="text-destructive">{detail.error.message}</p>
      </div>
    );
  }
  return <RunView detail={detail.data} />;
}

function BackLink() {
  return (
    <Link to="/" className={buttonVariants({ variant: "ghost", size: "sm" })}>
      <ArrowLeftIcon aria-hidden />
      Builds
    </Link>
  );
}

function RunView({ detail }: { detail: RunDetail }) {
  const { run, jobs, pending, approvals, artifacts } = detail;
  const state = displayState(run);
  const cancel = useRunAction(run.id, "cancel");
  const rerun = useRunAction(run.id, "rerunFailed");
  const buildJobs = jobs.filter((j) => j.name !== "plan");
  const records = useRunRecords(run.id, run.status === "completed");
  const allRuns = useRuns();
  const submissions = (allRuns.data ?? []).filter((r) => r.workflow === "submit" && r.sourceRunId === run.id);
  const submitResults = (records.data ?? []).filter((r) => r.artifactName.startsWith("submit-"));
  const plan = jobs.find((j) => j.name === "plan");
  // Both the records and the submit runs are needed: without the runs, a submit that a later run shipped looks unresolved.
  const outcome =
    run.workflow === "build" && records.isSuccess && allRuns.isSuccess
      ? runOutcome(run, jobs, records.data, submissions, submitHistoryFrom(allRuns.data))
      : null;
  // A build run whose outcome can't be read gets the warning too, rather than an unexplained rebuild.
  const outcomeFailed = run.workflow === "build" && (records.isError || allRuns.isError);
  const outcomeLoading = run.workflow === "build" && !outcome && !outcomeFailed;
  const badge = runBadge(state, run.status === "completed" ? outcome : null);
  const [rerunWarning, setRerunWarning] = useState(false);

  const act = (m: typeof cancel, done: string) =>
    m.mutate(undefined, { onSuccess: () => toast.success(done), onError: (e) => toast.error(e.message) });

  return (
    <>
      <div className="mb-2">
        <BackLink />
      </div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <TargetIcons targets={run.targets} />
            {run.workflow === "submit" ? "Submit " : ""}
            {run.targets.length ? targetLabels(run.targets) : run.title}
            <StatusBadge {...badge} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Run {run.id}</span>·<span className="font-mono text-xs">{shortSha(run.sha)}</span>
            <span className="truncate">{run.commitMessage}</span>·<span>{run.branch}</span>·
            <span>
              {run.actor?.login ?? "unknown"} {relativeTime(run.createdAt)}
            </span>
            {run.submit !== null && (
              <>
                ·<span className={run.submit ? "font-medium text-warning" : ""}>{run.submit ? "submits to the stores" : "build only"}</span>
              </>
            )}
            {run.sourceRunId && (
              <>
                ·
                <Link to="/runs/$runId" params={{ runId: String(run.sourceRunId) }} className="underline">
                  binary from run {run.sourceRunId}
                </Link>
              </>
            )}
          </span>
        }
        actions={
          <>
            <a href={run.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
              <BrandIcon icon="github" className="size-4" />
              Open on GitHub
              <ExternalLinkIcon aria-hidden className="size-3.5" />
            </a>
            {isActive(run) && (
              <Button variant="destructive" disabled={cancel.isPending} onClick={() => act(cancel, "Cancel requested")}>
                Cancel run
              </Button>
            )}
            {state === "failed" && (
              <Button
                variant="outline"
                disabled={rerun.isPending || outcomeLoading}
                onClick={() =>
                  outcomeFailed || (outcome && onlySubmitsFailed(outcome)) ? setRerunWarning(true) : act(rerun, "Re-running the failed jobs")
                }
              >
                Re-run failed jobs
              </Button>
            )}
          </>
        }
      />

      {(outcome || outcomeFailed) && (
        <RerunWarning
          open={rerunWarning}
          onOpenChange={setRerunWarning}
          outcome={outcome}
          artifacts={artifacts}
          jobs={buildJobs}
          pending={rerun.isPending}
          onRerun={() => {
            setRerunWarning(false);
            act(rerun, "Re-running the failed jobs");
          }}
        />
      )}

      {pending.length > 0 && <ApprovalCard detail={detail} />}

      {outcome && <FailedSubmitsCard run={run.id} outcome={outcome} artifacts={artifacts} />}

      {run.workflow === "build" && <ChangesCard runId={run.id} />}

      {run.status === "completed" &&
        submitResults.map((r) => {
          // The record alone isn't proof: the job can fail before its submit step and still upload the source record.
          const to = state === "succeeded" ? submittedTo(r.submit) : null;
          return (
            <div key={r.artifactId} className="mb-4 rounded-xl border px-4 py-3 text-sm">
              {TARGETS[r.target].label} {versionLabel(r)}:{" "}
              <span className={to ? "font-medium" : "text-destructive"}>{to ? `submitted to ${to}` : "not submitted (the run didn't finish its submit step)"}</span>
            </div>
          );
        })}

      {run.status === "completed" && records.isPending && <p className="mb-4 text-muted-foreground text-sm">Reading build records…</p>}
      {records.isError && (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-destructive">Couldn't read this run's build records: {records.error.message}</span>
          <Button size="sm" variant="outline" onClick={() => void records.refetch()}>
            Retry
          </Button>
        </div>
      )}

      {plan && displayState(plan) === "failed" && (
        <p className="mb-4 text-destructive text-sm">The plan job failed, so no build jobs started. Open it on GitHub for details.</p>
      )}

      {buildJobs.length === 0 && pending.length === 0 && (
        <p className="text-muted-foreground text-sm">{isActive(run) ? "Waiting for jobs to start…" : "This run has no jobs."}</p>
      )}

      <div className="flex flex-col gap-4">
        {buildJobs.map((job) => (
          <JobCard key={job.id} job={job} waiting={run.status === "waiting"} rejected={run.rejected} />
        ))}
      </div>

      {outcome && <BuildRecordsCard run={run} outcome={outcome} artifacts={artifacts} submissions={submissions} />}

      {artifacts.length > 0 && <ArtifactsCard artifacts={artifacts} />}

      {approvals.length > 0 && (
        <div className="mt-4 text-muted-foreground text-sm">
          {approvals.map((a, i) => (
            <div key={i}>
              {a.user} {a.state} {a.environments.join(", ")}
              {a.comment ? `: “${a.comment}”` : ""}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Shown instead of re-running straight away when every failed target was built and only its upload failed: a re-run
 * rebuilds each failed job's targets from scratch (new build numbers, and submits again the ones that already shipped).
 * A null outcome means the build records couldn't be read, so the dialog says what a re-run does without knowing more.
 */
function RerunWarning({
  open,
  onOpenChange,
  outcome,
  artifacts,
  jobs,
  pending,
  onRerun,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  outcome: RunOutcome | null;
  artifacts: Artifact[];
  jobs: Job[];
  pending: boolean;
  onRerun: () => void;
}) {
  const failedJobs = jobs.filter((j) => displayState(j) === "failed");
  const rebuilt = failedJobs.flatMap((j) => j.targets);
  const rebuilds = `Re-running the failed ${failedJobs.length === 1 ? "job" : "jobs"} (${failedJobs.map((j) => j.name).join(", ")}) rebuilds ${rebuilt.length ? targetLabels(rebuilt) : "its targets"} from scratch with new build numbers`;
  const targets = outcome?.targets ?? [];
  const shippedToo = targets.filter((o) => rebuilt.includes(o.target) && isTargetOk(o));
  const failed = targets.filter((o) => !isTargetOk(o));
  const label = (o: (typeof targets)[number]) => `${TARGETS[o.target].label}${o.record ? ` ${versionLabel(o.record)}` : ""}`;
  const live = (o: (typeof targets)[number]) => artifacts.some((a) => a.id === o.record?.artifactId && !a.expired);
  const open_ = failed.filter((o) => o.submittedIn === null);
  const gone = open_.filter((o) => !live(o));
  let advice: string;
  if (open_.length === 0) {
    advice = `${failed.length === 1 ? "It has" : "They have"} since been submitted (run ${[...new Set(failed.map((o) => o.submittedIn))].join(", ")}), so nothing is left to fix.`;
  } else if (gone.length === open_.length) {
    advice = `${gone.length === 1 ? "Its binary is" : "Their binaries are"} no longer on GitHub, so rebuilding is the only way to ship ${gone.length === 1 ? "it" : "them"}.`;
  } else {
    advice = `Use Submit to ship the existing ${open_.length === 1 ? "binary" : "binaries"} instead${gone.length ? ` (${gone.map(label).join(", ")} can only be rebuilt; ${gone.length === 1 ? "its binary is" : "their binaries are"} gone)` : ""}.`;
  }
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{outcome ? "Rebuild instead of submitting?" : "Re-run without knowing what failed?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {outcome ? (
              <>
                {failed.map(label).join(", ")} built fine; only the store upload failed. {rebuilds}
                {shippedToo.length ? `, including ${shippedToo.map(label).join(", ")}, which already shipped` : ""}. {advice}
              </>
            ) : (
              <>
                This run's build records couldn't be read, so the dashboard can't tell whether only a store upload failed. {rebuilds}. If a binary
                built and only its upload failed, Submit ships it without rebuilding.
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button />}>{outcome ? "Keep the builds" : "Cancel"}</AlertDialogClose>
          <Button variant="outline" disabled={pending} onClick={onRerun}>
            Re-run anyway
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Built binaries whose store upload failed and that no later run shipped, each with Submit (same confirmation and gate). */
function FailedSubmitsCard({ run, outcome, artifacts }: { run: number; outcome: RunOutcome; artifacts: Artifact[] }) {
  const [request, setRequest] = useState<SubmitRequest | null>(null);
  const failed = outcome.targets.filter(needsSubmit);
  if (failed.length === 0) return null;
  return (
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/6 p-4">
      <div>
        <div className="font-semibold">
          {failed.length === 1 ? "1 build" : `${failed.length} builds`} built but didn't reach the store
        </div>
        <div className="text-muted-foreground text-sm">
          Submit ships the binary this run already built with submit-store-build.yml, after your {ENVIRONMENT} approval. Nothing is rebuilt.
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {failed.map((o) => {
          const art = artifacts.find((a) => a.id === o.record?.artifactId);
          const available = art !== undefined && !art.expired && SUBMITTABLE.includes(o.target);
          return (
            <li key={o.target} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <TargetIcons targets={[o.target]} />
                <span className="font-medium">{TARGETS[o.target].label}</span>
                {o.record && <span className="font-mono">{versionLabel(o.record)}</span>}
                <span className="text-destructive-foreground">submit failed</span>
                {!available && <span className="text-muted-foreground">· binary {art?.expired ? "expired" : "no longer on GitHub"}</span>}
              </span>
              <Button size="sm" disabled={!available} onClick={() => setRequest({ runId: run, target: o.target, record: o.record })}>
                Submit to {storeName(o.target)}
              </Button>
            </li>
          );
        })}
      </ul>
      <SubmitBuildDialog request={request} onClose={() => setRequest(null)} />
    </div>
  );
}

function ApprovalCard({ detail }: { detail: RunDetail }) {
  const { run, pending } = detail;
  const [comment, setComment] = useState("");
  const [confirm, setConfirm] = useState(false);
  const review = useReview(run.id);
  const canApprove = pending.some((p) => p.canApprove);
  const reviewers = [...new Set(pending.flatMap((p) => p.reviewers))];
  const ships = [...new Set(run.targets.map((t) => TARGETS[t].ships))];

  const send = (state: "approved" | "rejected") =>
    review.mutate(
      { state, comment },
      {
        onSuccess: () => {
          toast.success(state === "approved" ? "Approved. The jobs are starting." : "Rejected. The run will stop.");
          setConfirm(false);
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-warning/45 bg-warning/8 p-4">
      <div>
        <div className="font-semibold">Waiting for review: {ENVIRONMENT}</div>
        <div className="text-muted-foreground text-sm">
          Waiting since {relativeTime(run.createdAt)} · reviewers: {reviewers.join(", ") || "none"}
        </div>
      </div>
      <div className="text-sm">
        Approving starts {run.targets.length ? targetLabels(run.targets) : "this run's jobs"}.{" "}
        {run.submit ? (
          <span className="font-semibold text-warning">Submit is on: binaries go to {ships.join(", ")}.</span>
        ) : run.submit === false ? (
          "Build only: nothing is submitted."
        ) : null}
      </div>
      {!canApprove && <div className="text-destructive text-sm">Your token's user can't approve this deployment.</div>}
      <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (optional)" aria-label="Review comment" className="min-h-0" rows={1} />
      <div className="flex gap-2">
        <Button disabled={!canApprove || review.isPending} onClick={() => (run.submit === false ? send("approved") : setConfirm(true))}>
          Approve and deploy
        </Button>
        <Button variant="destructive" disabled={!canApprove || review.isPending} onClick={() => send("rejected")}>
          Reject
        </Button>
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{run.submit ? "Approve and submit?" : "Approve a run that may submit?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {run.submit
                ? `This run ${run.workflow === "submit" ? "ships" : "builds"} ${run.targets.length ? targetLabels(run.targets) : "its targets"} and submits to ${ships.length ? ships.join(", ") : "the stores"}.`
                : "The dashboard can't tell from this run's name whether it submits, so treat it as one that does."}{" "}
              Store submissions can't be undone from here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button disabled={review.isPending} onClick={() => send("approved")}>
              Approve and submit
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function JobCard({ job, waiting, rejected }: { job: Job; waiting: boolean; rejected: boolean }) {
  // A job the reviewer turned away never ran a step; show that, not a failure.
  const state = waiting && job.status !== "completed" ? "waiting" : displayState({ ...job, rejected: rejected && job.steps.length === 0 && job.conclusion === "failure" });
  const finished = job.status === "completed";
  const [open, setOpen] = useState(false);
  const log = useJobLog(job.id, finished, open);
  const icons = job.targets.length ? job.targets : [];

  return (
    <Frame>
      <FrameHeader className="flex-row flex-wrap items-center justify-between gap-2 py-2">
        <FrameTitle className="flex items-center gap-2 text-base">
          {icons.length > 0 && <TargetIcons targets={icons} />}
          {job.name}
          <span className="font-normal text-muted-foreground text-xs">
            {job.targets.map((t) => TARGETS[t].profile).join(" → ")}
          </span>
        </FrameTitle>
        <span className="flex items-center gap-3 text-muted-foreground text-sm">
          {job.runner && <span>{job.labels[0] ?? job.runner}</span>}
          {state !== "waiting" && state !== "rejected" && <span>{duration(job.startedAt, job.completedAt)}</span>}
          <StatusBadge state={state} />
        </span>
      </FrameHeader>
      {job.steps.length > 0 && (
        <FramePanel className="p-0">
          <ol className="py-2">
            {job.steps.filter((s) => !s.name.startsWith("Post ")).map((s) => (
              <li key={s.number} className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 px-5 py-1 text-sm">
                <StatusDot state={displayState(s)} />
                <span className="truncate">{s.name}</span>
                <span className="font-mono text-muted-foreground text-xs">
                  {s.status === "queued" || s.status === "pending" ? "" : duration(s.startedAt, s.completedAt)}
                </span>
              </li>
            ))}
          </ol>
          <Collapsible open={open} onOpenChange={setOpen} className="border-t">
            <div className="flex items-center justify-between px-3 py-1.5">
              <CollapsibleTrigger
                disabled={!finished}
                className={buttonVariants({ variant: "ghost", size: "sm", className: "aria-expanded:bg-transparent" })}
              >
                <ChevronDownIcon aria-hidden className="size-4 transition-transform in-aria-expanded:rotate-180" />
                {finished ? "Log" : "Log (available when the job finishes)"}
              </CollapsibleTrigger>
              {!finished && (
                <a href={job.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "link", size: "sm" })}>
                  Live log on GitHub
                  <ExternalLinkIcon aria-hidden className="size-3.5" />
                </a>
              )}
            </div>
            <CollapsiblePanel>
              {log.isPending && <div className="px-5 py-4 text-muted-foreground text-sm">Loading the log…</div>}
              {log.isError && <div className="px-5 py-4 text-destructive text-sm">{log.error.message}</div>}
              {log.isSuccess && (log.data === null ? <div className="px-5 py-4 text-muted-foreground text-sm">GitHub has no log for this job.</div> : <LogViewer raw={log.data} jobId={job.id} />)}
            </CollapsiblePanel>
          </Collapsible>
        </FramePanel>
      )}
    </Frame>
  );
}

function ArtifactsCard({ artifacts }: { artifacts: Artifact[] }) {
  return (
    <Frame className="mt-4">
      <FrameHeader className="py-2">
        <FrameTitle>Artifacts</FrameTitle>
      </FrameHeader>
      <FramePanel className="p-0">
        <ul className="divide-y">
          {artifacts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <span className="min-w-0">
                <span className="font-mono text-sm">{a.name}.zip</span>
                <span className="ms-2 text-muted-foreground text-xs">
                  {bytes(a.sizeBytes)} ·{" "}
                  <span className={!a.expired && a.expiresAt && new Date(a.expiresAt).getTime() - Date.now() < 5 * 86_400_000 ? "text-warning" : ""}>
                    {a.expired ? "expired" : `expires ${relativeTime(a.expiresAt)}`}
                  </span>
                </span>
              </span>
              {a.expired ? (
                <Button variant="outline" size="sm" disabled>
                  Expired
                </Button>
              ) : (
                <a href={artifactDownloadUrl(a.id)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  <DownloadIcon aria-hidden />
                  Download
                </a>
              )}
            </li>
          ))}
        </ul>
      </FramePanel>
    </Frame>
  );
}
