import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isActive } from "@shared/status";
import type { TargetKey } from "@shared/targets";

import { api } from "@/lib/api";

/** Active runs poll every 5 s (GitHub answers 304s for free); idle lists every 30 s. */
const ACTIVE_MS = 5_000;
const IDLE_MS = 30_000;

export const keys = {
  session: ["session"] as const,
  runs: ["runs"] as const,
  run: (id: number) => ["run", id] as const,
  log: (jobId: number) => ["log", jobId] as const,
  settings: ["settings"] as const,
  stores: ["stores"] as const,
};

/** Whether a token is set can change from another tab, so the session refreshes on focus and every 30 s. */
export const useSession = () => useQuery({ queryKey: keys.session, queryFn: api.session, staleTime: 30_000, refetchOnWindowFocus: "always" });

export function useRuns(enabled = true) {
  return useQuery({
    queryKey: keys.runs,
    queryFn: api.runs,
    enabled,
    refetchInterval: (q) => (q.state.data?.some(isActive) ? ACTIVE_MS : IDLE_MS),
    // Keeps the waiting count and approval notifications current while the tab is in the background (304s are free).
    refetchIntervalInBackground: true,
  });
}

export function useRun(id: number) {
  return useQuery({
    queryKey: keys.run(id),
    queryFn: () => api.run(id),
    refetchInterval: (q) => (!q.state.data || isActive(q.state.data.run) ? ACTIVE_MS : IDLE_MS * 2),
  });
}

/** Build records only change when a run's artifacts do, so they're fetched once the run settles. */
export function useRunRecords(id: number, settled: boolean) {
  return useQuery({ queryKey: [...keys.run(id), "records", settled], queryFn: () => api.records(id), enabled: settled, staleTime: 5 * 60_000 });
}

/** Per-run records and job results for the Builds list. A settled run's only change is a re-run, which un-settles it. */
export function useListResults(ids: number[]) {
  return useQuery({
    queryKey: ["results", ids],
    queryFn: () => api.results(ids),
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    // Keeps artifact availability (and so the Submit action) current while the list stays open.
    refetchInterval: 2 * 60_000,
    placeholderData: (prev) => prev,
  });
}

export function useChanges(id: number, enabled: boolean) {
  return useQuery({ queryKey: [...keys.run(id), "changes"], queryFn: () => api.changes(id), enabled, staleTime: 10 * 60_000 });
}

export function useSubmitBuild() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (v: { runId: number; target: TargetKey }) => api.submitBuild(v.runId, v.target), onSuccess: (_res, v) => invalidate(v.runId) });
}

export function useJobLog(jobId: number, finished: boolean, enabled: boolean) {
  return useQuery({ queryKey: [...keys.log(jobId), finished], queryFn: () => api.jobLog(jobId), enabled: enabled && finished, staleTime: Infinity });
}

export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.settings });

function useInvalidate() {
  const qc = useQueryClient();
  return (id?: number) => {
    void qc.invalidateQueries({ queryKey: keys.runs });
    if (id !== undefined) void qc.invalidateQueries({ queryKey: keys.run(id) });
  };
}

export function useDispatch() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { targets: TargetKey[]; submit: boolean }) => api.dispatch(v.targets, v.submit),
    onSuccess: () => invalidate(),
  });
}

export function useReview(id: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { state: "approved" | "rejected"; comment: string }) => api.review(id, v.state, v.comment),
    onSettled: () => invalidate(id),
  });
}

export function useRunAction(id: number, action: "cancel" | "rerunFailed") {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: () => api[action](id), onSettled: () => invalidate(id) });
}

/** Every credential's save and remove, refreshing everything afterwards (store pages depend on them). */
export function useCredentials() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries();
  };
  return {
    github: useMutation({ mutationFn: api.setGitHubToken, onSuccess: refresh }),
    expo: useMutation({ mutationFn: api.setExpoToken, onSuccess: refresh }),
    asc: useMutation({ mutationFn: api.setAscKey, onSuccess: refresh }),
    play: useMutation({ mutationFn: api.setPlayServiceAccount, onSuccess: refresh }),
    clear: useMutation({ mutationFn: api.clearCredential, onSuccess: refresh }),
  };
}

/** Store status changes slowly (TestFlight processing takes minutes); the server caches it for a minute too. */
export function useStores() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: keys.stores, queryFn: () => api.stores(), refetchInterval: 60_000 });
  const refresh = useMutation({ mutationFn: () => api.stores(true), onSuccess: (data) => qc.setQueryData(keys.stores, data) });
  return { query, refresh };
}
