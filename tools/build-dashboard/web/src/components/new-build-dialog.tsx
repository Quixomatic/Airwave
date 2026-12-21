import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@airwave/ui/components/alert-dialog";
import { Button } from "@airwave/ui/components/button";
import { Switch } from "@airwave/ui/components/switch";
import { cn } from "@airwave/ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { DEPLOY_REF, TARGETS, TARGET_KEYS, type TargetKey } from "@shared/targets";
import { useState } from "react";
import { toast } from "sonner";

import { useDispatch } from "@/hooks/queries";

import { BrandIcon } from "./brand-icon";

const GROUPS = [
  { app: "tv-mobile", keys: TARGET_KEYS.filter((k) => TARGETS[k].app === "tv-mobile") },
  { app: "tv-native", keys: TARGET_KEYS.filter((k) => TARGETS[k].app === "tv-native") },
];

export function NewBuildDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [selected, setSelected] = useState<Set<TargetKey>>(new Set());
  const [submit, setSubmit] = useState(false);
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const toggle = (key: TargetKey) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const ordered = TARGET_KEYS.filter((k) => selected.has(k));
  const start = () =>
    dispatch.mutate(
      { targets: ordered, submit },
      {
        onSuccess: (res) => {
          toast.success(`Run ${res.runId} started. It waits for your approval before it signs anything.`);
          onOpenChange(false);
          setSelected(new Set());
          setSubmit(false);
          void navigate({ to: "/runs/$runId", params: { runId: String(res.runId) } });
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup className="max-w-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>New store build</AlertDialogTitle>
          <AlertDialogDescription>
            Starts store-builds.yml on {DEPLOY_REF}. Every job waits for your store-release approval before it fetches signing credentials or
            uses a build number.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-4 overflow-y-auto px-6 pb-6">
          {GROUPS.map((g) => (
            <fieldset key={g.app}>
              <legend className="mb-2 text-muted-foreground text-xs">{g.app}</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {g.keys.map((key) => {
                  const t = TARGETS[key];
                  const on = selected.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(key)}
                      className={cn(
                        "flex flex-col items-start gap-0.5 rounded-lg border bg-background p-3 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                        on && "border-primary ring-1 ring-primary",
                      )}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <BrandIcon icon={t.icon} />
                        {t.label}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {t.profile} · {t.ext}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={submit} onCheckedChange={setSubmit} />
            Submit after building
          </label>
          <div className="text-muted-foreground text-sm">
            {ordered.length === 0 && "Pick at least one target."}
            {ordered.length > 0 &&
              (submit ? (
                <ul className="list-inside list-disc">
                  {ordered.map((k) => (
                    <li key={k}>
                      {TARGETS[k].label} → {TARGETS[k].ships}
                    </li>
                  ))}
                </ul>
              ) : (
                "Build only. Nothing is submitted; the binaries are kept as run artifacts for 30 days."
              ))}
            {selected.has("apple_tv") && selected.has("ipad") && <p className="mt-1">Apple TV and iPad share one job and build one after the other.</p>}
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
          <Button disabled={ordered.length === 0 || dispatch.isPending} onClick={start}>
            {dispatch.isPending ? "Starting…" : `Start ${ordered.length || ""} build${ordered.length === 1 ? "" : "s"}`.replace("  ", " ")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
