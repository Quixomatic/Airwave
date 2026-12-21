import { Button, buttonVariants } from "@airwave/ui/components/button";
import { Frame, FramePanel } from "@airwave/ui/components/frame";
import { Skeleton } from "@airwave/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import { needsSubmit, runOutcome, submitHistoryFrom, submittedTo } from "@shared/outcome";
import { displayState, isActive } from "@shared/status";
import { SUBMITTABLE, TARGETS } from "@shared/targets";
import type { RunResults, RunSummary } from "@shared/types";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { NewBuildDialog } from "@/components/new-build-dialog";
import { PageHeader } from "@/components/layout";
import { StatusBadge, runBadge } from "@/components/status-badge";
import { SubmitBuildDialog, type SubmitRequest } from "@/components/submit-build-dialog";
import { TargetIcons, targetLabels } from "@/components/target-icons";
import { TargetChip } from "@/components/target-outcome";
import { useListResults, useRuns, useSession } from "@/hooks/queries";
import { duration, relativeTime, shortSha, versionLabel } from "@/lib/format";

const FILTERS = [
  { id: "all", label: "All", match: () => true },
  { id: "active", label: "Active", match: (r: RunSummary) => isActive(r) },
  { id: "waiting", label: "Waiting", match: (r: RunSummary) => r.status === "waiting" },
  { id: "failed", label: "Failed", match: (r: RunSummary) => displayState(r) === "failed" },
  { id: "submissions", label: "Submit runs", match: (r: RunSummary) => r.workflow === "submit" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

function runHeadline(run: RunSummary): string {
  if (run.workflow === "submit") return `Submit ${run.targets.length ? targetLabels(run.targets) : "build"}${run.sourceRunId ? ` from run ${run.sourceRunId}` : ""}`;
  return run.targets.length ? targetLabels(run.targets) : run.title;
}

function runKind(run: RunSummary): string {
  if (run.workflow === "submit") return "submit-store-build";
  return run.submit === true ? "build + submit" : run.submit === false ? "build only" : "store-builds";
}

export function BuildsPage() {
  const session = useSession();
  const tokenSet = session.data?.githubTokenSet === true;
  const runs = useRuns(tokenSet);
  const [filter, setFilter] = useState<FilterId>("all");
  const [newOpen, setNewOpen] = useState(false);
  const [submitRequest, setSubmitRequest] = useState<SubmitRequest | null>(null);

  const waiting = runs.data?.filter((r) => r.status === "waiting") ?? [];
  const match = FILTERS.find((f) => f.id === filter)?.match ?? (() => true);
  const shown = runs.data?.filter(match) ?? [];
  // Each finished run's build records (version, submit result; cached on the server after the first read) and job
  // results, for every target's outcome.
  const settledIds = shown.filter((r) => r.status === "completed" && r.conclusion !== "cancelled").map((r) => r.id).slice(0, 30);
  const results = useListResults(settledIds);
  const submitRuns = runs.data?.filter((r) => r.workflow === "submit") ?? [];
  const historyFrom = submitHistoryFrom(runs.data ?? []);

  return (
    <>
      <PageHeader
        title="Builds"
        subtitle="Store builds run with eas build --local on GitHub runners (store-builds.yml), and earlier builds ship with submit-store-build.yml."
        actions={
          <Button onClick={() => setNewOpen(true)} disabled={!tokenSet}>
            <PlusIcon aria-hidden />
            New build
          </Button>
        }
      />
      <NewBuildDialog open={newOpen} onOpenChange={setNewOpen} />

      {session.isError && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3">
          <div className="text-sm">
            <div className="font-medium">Can't reach the dashboard server</div>
            <div className="text-muted-foreground">{session.error.message}</div>
          </div>
          <Button variant="outline" disabled={session.isFetching} onClick={() => void session.refetch()}>
            Retry
          </Button>
        </div>
      )}

      {session.data && !tokenSet && (
        <Frame className="mb-5">
          <FramePanel className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">Add a GitHub token to get started</div>
              <div className="text-muted-foreground text-sm">The dashboard reads and starts runs with a fine-grained token kept in Windows Credential Manager.</div>
            </div>
            <Link to="/settings" className={buttonVariants()}>
              Open Settings
            </Link>
          </FramePanel>
        </Frame>
      )}

      {waiting.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3">
          <div className="min-w-0">
            <div className="font-medium">
              {waiting.length} run{waiting.length === 1 ? " is" : "s are"} waiting for store-release approval
            </div>
            <div className="text-muted-foreground text-sm">
              Approving lets the jobs fetch signing credentials and use build numbers
              {waiting.some((r) => r.submit) ? ", and submit to the stores" : ""}.
            </div>
          </div>
          <Link to="/runs/$runId" params={{ runId: String(waiting[0]?.id) }} className={buttonVariants({ variant: "outline" })}>
            Review
          </Link>
        </div>
      )}

      {tokenSet && (
        <Frame>
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter runs">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className="rounded-md px-2.5 py-1 text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-background aria-selected:text-foreground"
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-muted-foreground text-xs">{runs.isFetching ? "Refreshing…" : "Live from GitHub"}</span>
          </div>
          <FramePanel className="p-0">
            {runs.isPending && (
              <div className="divide-y">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-3">
                    <Skeleton className="size-8 rounded-lg" />
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="ms-auto h-5 w-24" />
                  </div>
                ))}
              </div>
            )}
            {runs.isError && <div className="px-4 py-8 text-center text-destructive text-sm">{runs.error.message}</div>}
            {runs.isSuccess && shown.length === 0 && (
              <div className="px-4 py-10 text-center text-muted-foreground text-sm">
                {runs.data.length === 0 ? "No store runs yet. Start one with New build." : "No runs match this filter."}
                {runs.data.length > 0 && (
                  <Button variant="link" onClick={() => setFilter("all")}>
                    Show all
                  </Button>
                )}
              </div>
            )}
            {/* One grid for every row (each row is a subgrid), so the icon gutter is as wide as the widest row's icons. */}
            <ul className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 divide-y md:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_7rem_auto]">
              {shown.map((run) => (
                <RunRow key={run.id} run={run} results={results.data?.[run.id] ?? null} submitRuns={submitRuns} historyFrom={historyFrom} onSubmit={setSubmitRequest} />
              ))}
            </ul>
          </FramePanel>
        </Frame>
      )}
      <SubmitBuildDialog request={submitRequest} onClose={() => setSubmitRequest(null)} />
    </>
  );
}

function RunRow({
  run,
  results,
  submitRuns,
  historyFrom,
  onSubmit,
}: {
  run: RunSummary;
  results: RunResults | null;
  submitRuns: RunSummary[];
  historyFrom: string | null;
  onSubmit: (request: SubmitRequest) => void;
}) {
  const state = displayState(run);
  // A re-run makes a settled run active again; its earlier results (kept as placeholder data) no longer apply.
  const settled = run.status === "completed" && results ? results : null;
  const outcome = run.workflow === "build" && settled ? runOutcome(run, settled.jobs, settled.records, submitRuns, historyFrom) : null;
  const submitted = run.workflow === "submit" ? (settled?.records ?? []).filter((r) => r.artifactName.startsWith("submit-")) : [];
  const live = new Set(settled?.liveArtifactIds ?? []);
  return (
    <li className="relative col-span-full grid grid-cols-subgrid items-center gap-y-1 px-4 py-3 hover:bg-muted/40 has-[a:focus-visible]:bg-muted/60">
      <TargetIcons targets={run.targets} />
      <span className="min-w-0">
        <Link
          to="/runs/$runId"
          params={{ runId: String(run.id) }}
          className="block truncate font-medium outline-none after:absolute after:inset-0 after:content-['']"
        >
          {runHeadline(run)}
        </Link>
        <span className="block truncate text-muted-foreground text-xs">
          {runKind(run)} · run {run.id}
          {run.attempt > 1 ? ` · attempt ${run.attempt}` : ""}
        </span>
        {outcome && outcome.targets.length > 0 && !run.rejected && (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {outcome.targets.map((o) => {
              const canSubmit = needsSubmit(o) && o.record !== null && live.has(o.record.artifactId) && SUBMITTABLE.includes(o.target);
              return (
                <TargetChip
                  key={o.target}
                  outcome={o}
                  onSubmit={canSubmit ? () => onSubmit({ runId: run.id, target: o.target, record: o.record }) : undefined}
                />
              );
            })}
          </span>
        )}
        {submitted.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {submitted.map((r) => (
              <span key={`${r.artifactId}-${r.target}`} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px]" title={TARGETS[r.target].label}>
                {TARGETS[r.target].label} {versionLabel(r)} → {(state === "succeeded" && submittedTo(r.submit)) || "not submitted"}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="hidden min-w-0 md:block">
        <span className="block truncate text-sm">
          <span className="font-mono text-muted-foreground text-xs">{shortSha(run.sha)}</span> {run.commitMessage}
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          {run.actor && <img src={run.actor.avatarUrl} alt="" className="size-4 rounded-full" />}
          {run.actor?.login ?? "unknown"} · {run.branch} · {relativeTime(run.createdAt)}
        </span>
      </span>
      <span className="hidden text-muted-foreground text-sm md:block">
        {state === "waiting" || state === "queued" ? "—" : duration(run.startedAt, isActive(run) ? null : run.updatedAt)}
      </span>
      <StatusBadge {...runBadge(state, outcome)} className="justify-self-end" />
    </li>
  );
}
