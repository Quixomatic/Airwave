import { useNavigate } from "@tanstack/react-router";
import { TARGETS } from "@shared/targets";
import type { RunSummary } from "@shared/types";
import { useEffect, useRef, useState } from "react";

const KEY = "build-dashboard:notify";

const readPref = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

/** The "notify me when a run waits for approval" preference, which also asks the browser for permission. */
export function useNotifyPreference() {
  const [on, setOn] = useState(readPref);
  const permission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
  const set = async (next: boolean) => {
    if (next && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      if ((await Notification.requestPermission()) !== "granted") return;
    }
    try {
      localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* private mode */
    }
    setOn(next);
  };
  return { on, set, permission };
}

/**
 * Puts the waiting count in the tab title and, if enabled, raises a desktop notification when a run newly starts
 * waiting for store-release approval (only while the dashboard is open somewhere).
 */
export function useWaitingAlerts(runs: RunSummary[] | undefined) {
  const seen = useRef<Set<number> | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!runs) return;
    const waiting = runs.filter((r) => r.status === "waiting");
    document.title = waiting.length ? `(${waiting.length}) Airwave Builds` : "Airwave Builds";
    const first = seen.current === null;
    const known = seen.current ?? new Set<number>();
    const fresh = waiting.filter((r) => !known.has(r.id));
    seen.current = new Set(waiting.map((r) => r.id));
    if (first || fresh.length === 0 || !readPref() || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const run of fresh) {
      const what = run.targets.map((t) => TARGETS[t].label).join(", ") || run.title;
      const n = new Notification("Store run waiting for approval", {
        body: `${run.workflow === "submit" ? "Submit " : ""}${what}${run.submit ? " (submits to the stores)" : ""}`,
        tag: `run-${run.id}`,
      });
      n.onclick = () => {
        window.focus();
        void navigate({ to: "/runs/$runId", params: { runId: String(run.id) } });
        n.close();
      };
    }
  }, [runs, navigate]);
}
