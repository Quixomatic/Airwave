import { Badge } from "@airwave/ui/components/badge";
import { Button } from "@airwave/ui/components/button";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { cn } from "@airwave/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { needsSubmit, type RunOutcome } from "@shared/outcome";
import { displayState } from "@shared/status";
import { SUBMITTABLE, TARGETS } from "@shared/targets";
import type { Artifact, BuildRecord, RunSummary } from "@shared/types";
import { useState } from "react";

import { bytes, relativeTime, versionLabel } from "@/lib/format";

import { BrandIcon } from "./brand-icon";
import { StatusBadge } from "./status-badge";
import { SubmitBuildDialog, type SubmitRequest } from "./submit-build-dialog";
import { outcomeLook, storeName } from "./target-outcome";

const VARIANT = { success: "success", error: "error", muted: "outline", info: "info" } as const;

/**
 * One row per built target from the run's <target>.json records, with "Submit this build" for targets that ship
 * through submit-store-build.yml. A target whose submit failed (and that no later run shipped) is highlighted, with
 * Submit as its main action. Submissions started from here are listed under the run.
 */
export function BuildRecordsCard({
  run,
  outcome,
  artifacts,
  submissions,
}: {
  run: RunSummary;
  outcome: RunOutcome;
  artifacts: Artifact[];
  submissions: RunSummary[];
}) {
  const [request, setRequest] = useState<SubmitRequest | null>(null);
  const builds = outcome.targets.filter((o): o is typeof o & { record: BuildRecord } => o.record !== null);
  const expiry = (r: BuildRecord) => artifacts.find((a) => a.id === r.artifactId);

  if (builds.length === 0 && submissions.length === 0) return null;

  return (
    <Frame className="mt-4">
      <FrameHeader className="py-2">
        <FrameTitle>Builds</FrameTitle>
      </FrameHeader>
      <FramePanel className="p-0">
        <ul className="divide-y">
          {builds.map((o) => {
            const r = o.record;
            const t = TARGETS[r.target];
            const art = expiry(r);
            // A cached record can outlive its artifact; then the binary is gone even though the row stays.
            const unavailable = !art || art.expired;
            const look = outcomeLook(o);
            const retry = needsSubmit(o);
            const shipped = o.submittedIn !== null || o.kind === "submitted";
            const canSubmit = SUBMITTABLE.includes(r.target) && !unavailable && run.status === "completed";
            const daysLeft = art?.expiresAt ? (new Date(art.expiresAt).getTime() - Date.now()) / 86_400_000 : null;
            return (
              <li
                key={`${r.artifactId}-${r.target}`}
                className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3", retry && "bg-destructive/6 shadow-[inset_3px_0_0_var(--destructive)]")}
              >
                <span className="grid size-8 place-items-center rounded-lg bg-muted">
                  <BrandIcon icon={t.icon} />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t.label}</span>
                    <span className="font-mono text-sm">{versionLabel(r)}</span>
                    <Badge variant={VARIANT[look.tone]}>{o.kind === "submitted" && o.submittedIn === null ? r.submit : look.label}</Badge>
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    {retry && <span className="text-destructive-foreground">The binary built, but its store upload failed. Submit it again without rebuilding · </span>}
                    {r.app} · {r.profile} · {r.file}
                    {r.sizeBytes !== null ? ` · ${bytes(r.sizeBytes)}` : ""}
                    {r.buildMinutes !== null ? ` · built in ${r.buildMinutes} min` : ""}
                    {r.validation ? ` · ${r.validation}` : ""}
                    {art && !unavailable && daysLeft !== null && (
                      <span className={daysLeft < 5 ? "text-warning" : ""}> · binary expires {relativeTime(art.expiresAt)}</span>
                    )}
                    {unavailable && <span className="text-destructive"> · binary {art ? "expired" : "no longer on GitHub"}</span>}
                  </span>
                </span>
                {SUBMITTABLE.includes(r.target) ? (
                  <Button
                    size="sm"
                    variant={shipped ? "outline" : "default"}
                    disabled={!canSubmit}
                    onClick={() => setRequest({ runId: run.id, target: r.target, record: r })}
                  >
                    {shipped ? "Submit again" : `${retry ? "Retry submit" : "Submit"} to ${storeName(r.target)}`}
                  </Button>
                ) : (
                  <span className="text-muted-foreground text-xs">Upload the APK to Amazon by hand</span>
                )}
              </li>
            );
          })}
        </ul>
        {submissions.length > 0 && (
          <div className="border-t px-5 py-3">
            <div className="mb-2 text-muted-foreground text-xs">Submissions of this run's builds</div>
            <ul className="flex flex-col gap-1.5">
              {submissions.map((s) => (
                <li key={s.id}>
                  <Link to="/runs/$runId" params={{ runId: String(s.id) }} className="flex flex-wrap items-center gap-2 text-sm hover:underline">
                    {s.targets.map((t) => TARGETS[t].label).join(", ") || "Submit"} · run {s.id} · {relativeTime(s.createdAt)}
                    <StatusBadge state={displayState(s)} />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </FramePanel>
      <SubmitBuildDialog request={request} onClose={() => setRequest(null)} />
    </Frame>
  );
}
