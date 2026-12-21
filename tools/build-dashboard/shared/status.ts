import type { Job, RunSummary } from "./types";

/** One display state for a run or job, from GitHub's status + conclusion pair. */
export type DisplayState = "queued" | "waiting" | "running" | "succeeded" | "failed" | "rejected" | "cancelled" | "skipped";

export function displayState(item: Pick<RunSummary | Job, "status" | "conclusion"> & { rejected?: boolean }): DisplayState {
  if (item.rejected && item.status === "completed") return "rejected";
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
