import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@airwave/ui/components/alert-dialog";
import { Badge } from "@airwave/ui/components/badge";
import { Button } from "@airwave/ui/components/button";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { Link, useNavigate } from "@tanstack/react-router";
import { displayState } from "@shared/status";
import { SUBMITTABLE, TARGETS, type TargetKey } from "@shared/targets";
import type { Artifact, BuildRecord, RunSummary } from "@shared/types";
import { useState } from "react";
import { toast } from "sonner";

import { useSubmitBuild } from "@/hooks/queries";
import { bytes, relativeTime } from "@/lib/format";

import { BrandIcon } from "./brand-icon";
import { StatusBadge } from "./status-badge";

/** A record's "submit" field holds a destination only after a submit step succeeded. */
export const submittedTo = (submit: string): string | null => (!submit || submit === "not requested" || submit === "failed" ? null : submit);

/** "submit" field → a short label and badge look. */
function submitLook(submit: string): { label: string; variant: "success" | "error" | "outline" } {
  if (submit === "failed") return { label: "Submit failed", variant: "error" };
  const to = submittedTo(submit);
  return to ? { label: to, variant: "success" } : { label: "Not submitted", variant: "outline" };
}

export const versionLabel = (r: Pick<BuildRecord, "version" | "buildNumber">) => `${r.version || "?"} (${r.buildNumber ?? "?"})`;

/**
 * One row per built target from the run's <target>.json records, with "Submit this build" for targets that ship
 * through submit-store-build.yml. Submissions started from here are listed under the run.
 */
export function BuildRecordsCard({
  run,
  records,
  artifacts,
  submissions,
}: {
  run: RunSummary;
  records: BuildRecord[];
  artifacts: Artifact[];
  submissions: RunSummary[];
}) {
  const [confirm, setConfirm] = useState<TargetKey | null>(null);
  const submit = useSubmitBuild(run.id);
  const navigate = useNavigate();
  const builds = records.filter((r) => r.artifactName.startsWith("store-"));
  const expiry = (r: BuildRecord) => artifacts.find((a) => a.id === r.artifactId);

  const start = (target: TargetKey) =>
    submit.mutate(target, {
      onSuccess: (res) => {
        toast.success(`Submit run ${res.runId} started. It waits for your store-release approval.`);
        setConfirm(null);
        void navigate({ to: "/runs/$runId", params: { runId: String(res.runId) } });
      },
      onError: (e) => toast.error(e.message),
    });

  if (builds.length === 0 && submissions.length === 0) return null;

  return (
    <Frame className="mt-4">
      <FrameHeader className="py-2">
        <FrameTitle>Builds</FrameTitle>
      </FrameHeader>
      <FramePanel className="p-0">
        <ul className="divide-y">
          {builds.map((r) => {
            const t = TARGETS[r.target];
            const art = expiry(r);
            // A cached record can outlive its artifact; then the binary is gone even though the row stays.
            const unavailable = !art || art.expired;
            const later = submissions.find((s) => s.targets.includes(r.target) && displayState(s) === "succeeded");
            const look = later ? { label: `Submitted in run ${later.id}`, variant: "success" as const } : submitLook(r.submit);
            const shipped = Boolean(later) || submittedTo(r.submit) !== null;
            const canSubmit = SUBMITTABLE.includes(r.target) && !unavailable && run.status === "completed";
            const daysLeft = art?.expiresAt ? (new Date(art.expiresAt).getTime() - Date.now()) / 86_400_000 : null;
            return (
              <li key={`${r.artifactId}-${r.target}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3">
                <span className="grid size-8 place-items-center rounded-lg bg-muted">
                  <BrandIcon icon={t.icon} />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t.label}</span>
                    <span className="font-mono text-sm">{versionLabel(r)}</span>
                    <Badge variant={look.variant}>{look.label}</Badge>
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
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
                  <Button size="sm" variant={shipped ? "outline" : "default"} disabled={!canSubmit || submit.isPending} onClick={() => setConfirm(r.target)}>
                    {shipped ? "Submit again" : `Submit to ${t.ships.startsWith("TestFlight") ? "TestFlight" : "Play"}`}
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
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogPopup>
          {confirm && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Submit {TARGETS[confirm].label}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Starts submit-store-build.yml for run {run.id}'s {TARGETS[confirm].label} binary
                  {(() => {
                    const r = builds.find((b) => b.target === confirm);
                    return r ? ` (${versionLabel(r)})` : "";
                  })()}
                  . It waits for your store-release approval, then ships to {TARGETS[confirm].ships}. Nothing is rebuilt.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
                <Button disabled={submit.isPending} onClick={() => start(confirm)}>
                  {submit.isPending ? "Starting…" : "Start submit run"}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogPopup>
      </AlertDialog>
    </Frame>
  );
}
