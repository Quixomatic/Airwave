import { Badge } from "@airwave/ui/components/badge";
import type { DisplayState } from "@shared/status";
import { cn } from "@airwave/ui/lib/utils";

const LOOK: Record<DisplayState, { label: string; variant: "info" | "warning" | "success" | "error" | "outline"; dot: string }> = {
  queued: { label: "Queued", variant: "outline", dot: "bg-muted-foreground" },
  waiting: { label: "Waiting for approval", variant: "warning", dot: "bg-warning" },
  running: { label: "Building", variant: "info", dot: "bg-info animate-pulse" },
  succeeded: { label: "Succeeded", variant: "success", dot: "bg-success" },
  failed: { label: "Failed", variant: "error", dot: "bg-destructive" },
  rejected: { label: "Rejected", variant: "outline", dot: "bg-destructive" },
  cancelled: { label: "Cancelled", variant: "outline", dot: "bg-muted-foreground" },
  skipped: { label: "Skipped", variant: "outline", dot: "bg-muted-foreground" },
};

export function StatusBadge({ state, label, className }: { state: DisplayState; label?: string; className?: string }) {
  const look = LOOK[state];
  return (
    <Badge variant={look.variant} size="lg" className={cn("gap-1.5", className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", look.dot)} />
      {label ?? look.label}
    </Badge>
  );
}

export function StatusDot({ state }: { state: DisplayState }) {
  return <span role="img" aria-label={LOOK[state].label} className={cn("inline-block size-2.5 shrink-0 rounded-full", LOOK[state].dot)} />;
}
