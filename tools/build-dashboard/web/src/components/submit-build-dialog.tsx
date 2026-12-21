import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@airwave/ui/components/alert-dialog";
import { Button } from "@airwave/ui/components/button";
import { useNavigate } from "@tanstack/react-router";
import { TARGETS, type TargetKey } from "@shared/targets";
import type { BuildRecord } from "@shared/types";
import { toast } from "sonner";

import { useSubmitBuild } from "@/hooks/queries";
import { versionLabel } from "@/lib/format";


export interface SubmitRequest {
  runId: number;
  target: TargetKey;
  record: BuildRecord | null;
}

/**
 * The one confirmation before shipping an earlier build: it starts submit-store-build.yml, which still waits for the
 * store-release approval, then opens the new run. Used by the run page and the Builds list.
 */
export function SubmitBuildDialog({ request, onClose }: { request: SubmitRequest | null; onClose: () => void }) {
  const submit = useSubmitBuild();
  const navigate = useNavigate();

  const start = (r: SubmitRequest) =>
    submit.mutate(
      { runId: r.runId, target: r.target },
      {
        onSuccess: (res) => {
          toast.success(`Submit run ${res.runId} started. It waits for your store-release approval.`);
          onClose();
          void navigate({ to: "/runs/$runId", params: { runId: String(res.runId) } });
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogPopup>
        {request && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Submit {TARGETS[request.target].label}?</AlertDialogTitle>
              <AlertDialogDescription>
                Starts submit-store-build.yml for run {request.runId}'s {TARGETS[request.target].label} binary
                {request.record ? ` (${versionLabel(request.record)})` : ""}. It waits for your store-release approval, then ships to{" "}
                {TARGETS[request.target].ships}. Nothing is rebuilt.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
              <Button disabled={submit.isPending} onClick={() => start(request)}>
                {submit.isPending ? "Starting…" : "Start submit run"}
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
