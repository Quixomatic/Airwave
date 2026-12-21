import { Button } from "@airwave/ui/components/button";
import { cn } from "@airwave/ui/lib/utils";
import type { TargetOutcome } from "@shared/outcome";
import { TARGETS, type TargetKey } from "@shared/targets";
import { CheckCheckIcon, CheckIcon, CircleDashedIcon, LoaderIcon, PackageIcon, SendIcon, XIcon } from "lucide-react";
import type { ComponentType } from "react";

import { versionLabel } from "@/lib/format";


type Tone = "success" | "error" | "muted" | "info";

/** Where a target's binary goes, in a word. */
export const storeName = (target: TargetKey) => (TARGETS[target].ships.startsWith("TestFlight") ? "TestFlight" : "Play");

/** One target's outcome as a short label, tone and icon (a later submit run turns a failed submit into a success). */
export function outcomeLook(o: TargetOutcome): { label: string; tone: Tone; Icon: ComponentType<{ className?: string }>; title: string } {
  const look = baseLook(o);
  return { ...look, title: `${TARGETS[o.target].label}: ${look.title ?? look.label}` };
}

function baseLook(o: TargetOutcome): { label: string; tone: Tone; Icon: ComponentType<{ className?: string }>; title?: string } {
  if (o.submittedIn !== null) {
    const title = o.kind === "submit-failed" ? `this run's submit failed; run ${o.submittedIn} submitted the binary` : `submitted by run ${o.submittedIn}`;
    return { label: `submitted in run ${o.submittedIn}`, tone: "success", Icon: CheckCheckIcon, title };
  }
  switch (o.kind) {
    case "submitted":
      return { label: `→ ${storeName(o.target)}`, tone: "success", Icon: CheckIcon, title: `built and submitted to ${o.record?.submit || storeName(o.target)}` };
    case "built":
      return { label: "built", tone: "success", Icon: PackageIcon };
    case "submit-failed":
      return o.laterUnknown
        ? { label: "submit failed", tone: "error", Icon: SendIcon, title: "built, but the submit failed; a later submit run may exist beyond the runs listed here, so check before submitting again" }
        : { label: "submit failed", tone: "error", Icon: SendIcon, title: "built, but the submit failed; Submit ships this binary without rebuilding" };
    case "validation-failed":
      return { label: "validation failed", tone: "error", Icon: XIcon, title: "built, but App Store Connect validation failed" };
    case "build-failed":
      return { label: "build failed", tone: "error", Icon: XIcon };
    case "not-built":
      return { label: "not built", tone: "muted", Icon: CircleDashedIcon };
    case "cancelled":
      return { label: "cancelled", tone: "muted", Icon: CircleDashedIcon };
    case "in-progress":
      return { label: "building", tone: "info", Icon: LoaderIcon };
  }
}

const TONE: Record<Tone, string> = {
  success: "border-success/30 bg-success/8 text-success-foreground",
  error: "border-destructive/40 bg-destructive/8 text-destructive-foreground",
  muted: "border-border bg-muted text-muted-foreground",
  info: "border-info/30 bg-info/8 text-info-foreground",
};

/**
 * A target chip on the Builds list: label, version and outcome. A built binary whose submit failed (and that no later
 * run shipped) carries a Submit action, which opens the same confirmation as the run page.
 */
export function TargetChip({ outcome, onSubmit }: { outcome: TargetOutcome; onSubmit?: () => void }) {
  const look = outcomeLook(outcome);
  const t = TARGETS[outcome.target];
  return (
    <span title={look.title} className={cn("inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md border ps-1.5 text-[11px]", onSubmit ? "pe-0.5" : "pe-1.5", TONE[look.tone])}>
      <look.Icon className="size-3 shrink-0" aria-hidden />
      <span className="font-medium">{t.label}</span>
      {outcome.record && <span className="font-mono opacity-80">{versionLabel(outcome.record)}</span>}
      <span className="opacity-80">{look.label}</span>
      {onSubmit && (
        <Button
          size="xs"
          variant="outline"
          className="relative z-10 ms-1 h-5 px-1.5 text-[11px]"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onSubmit();
          }}
        >
          <SendIcon aria-hidden className="size-3" />
          Submit
        </Button>
      )}
    </span>
  );
}
