import { Badge } from "@airwave/ui/components/badge";
import type { DisplayState } from "@shared/status";
import { cn } from "@airwave/ui/lib/utils";

/** A run's state, plus "partial": it failed, but some of its targets succeeded. */
export type BadgeState = DisplayState | "partial";

const LOOK: Record<BadgeState, { label: string; variant: "info" | "warning" | "success" | "error" | "outline"; dot: string; className?: string }> = {
  queued: { label: "Queued", variant: "outline", dot: "bg-muted-foreground" },
  waiting: { label: "Waiting for approval", variant: "warning", dot: "bg-warning" },
  running: { label: "Building", variant: "info", dot: "bg-info animate-pulse" },
  succeeded: { label: "Succeeded", variant: "success", dot: "bg-success" },
  failed: { label: "Failed", variant: "error", dot: "bg-destructive" },
  partial: {
    label: "Partial",
    variant: "outline",
    // Half success, half failure; violet keeps it apart from the amber "waiting" and the red "failed".
    dot: "bg-[linear-gradient(90deg,var(--success)_50%,var(--destructive)_50%)]",
    className: "border-transparent bg-violet-500/10 text-violet-700 dark:bg-violet-500/18 dark:text-violet-300",
  },
  rejected: { label: "Rejected", variant: "outline", dot: "bg-destructive" },
  cancelled: { label: "Cancelled", variant: "outline", dot: "bg-muted-foreground" },
  skipped: { label: "Skipped", variant: "outline", dot: "bg-muted-foreground" },
};

export function StatusBadge({ state, label, title, className }: { state: BadgeState; label?: string; title?: string; className?: string }) {
  const look = LOOK[state];
  return (
    <Badge variant={look.variant} size="lg" title={title} className={cn("gap-1.5", look.className, className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", look.dot)} />
      {label ?? look.label}
    </Badge>
  );
}

export function StatusDot({ state }: { state: BadgeState }) {
  return <span role="img" aria-label={LOOK[state].label} className={cn("inline-block size-2.5 shrink-0 rounded-full", LOOK[state].dot)} />;
}

/** "Partial 5/6" for a failed run with some targets through, else the run's own state. */
export function runBadge(state: DisplayState, outcome: { partial: boolean; succeeded: number; total: number } | null): { state: BadgeState; label?: string; title?: string } {
  if (!outcome?.partial) return { state };
  return {
    state: "partial",
    label: `Partial ${outcome.succeeded}/${outcome.total}`,
    title: `${outcome.succeeded} of ${outcome.total} targets succeeded`,
  };
}
