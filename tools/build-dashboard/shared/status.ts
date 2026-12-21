import type { Job, RunSummary } from "./types";

/** One display state for a run or job, from GitHub's status + conclusion pair. */
export type DisplayState = "queued" | "waiting" | "running" | "succeeded" | "failed" | "cancelled" | "skipped";

export function displayState(item: Pick<RunSummary | Job, "status" | "conclusion">): DisplayState {
  switch (item.status) {
    case "waiting":
      return "waiting";
    case "in_progress":
      return "running";
    case "completed":
      switch (item.conclusion) {
        case "success":
          return "succeeded";
        case "cancelled":
          return "cancelled";
        case "skipped":
        case "neutral":
          return "skipped";
        default:
          return "failed";
      }
    default:
      return "queued";
  }
}

export const isActive = (item: Pick<RunSummary, "status">): boolean => item.status !== "completed";
