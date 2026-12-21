import type { ApiError, BuildRecord, ChangeSet, DispatchResult, RunDetail, RunResults, RunSummary, Session, SettingsStatus, StoreStatus } from "@shared/types";
import type { TargetKey } from "@shared/targets";

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let csrf: Promise<string> | null = null;

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      message = ((await res.json()) as ApiError).error || message;
    } catch {
      /* not JSON */
    }
    throw new ApiFailure(res.status, message);
  }
  return (await res.json()) as T;
}

/** The one fetch chokepoint: same-origin only, CSRF header on every write. */
async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    csrf ??= getSession().then((s) => s.csrf);
    headers["X-CSRF-Token"] = await csrf.catch((e: unknown) => {
      csrf = null;
      throw e;
    });
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  // The server mints a new token on every start; after a restart, fetch the new one and retry once.
  if (res.status === 403 && method !== "GET" && !retried) {
    csrf = null;
    return request<T>(method, path, body, true);
  }
  return parse<T>(res);
}

export function getSession(): Promise<Session> {
  return fetch("/api/session", { credentials: "same-origin" }).then((r) => parse<Session>(r));
}

export const api = {
  session: getSession,
  runs: () => request<RunSummary[]>("GET", "/runs"),
  run: (id: number) => request<RunDetail>("GET", `/runs/${id}`),
  dispatch: (targets: TargetKey[], submit: boolean) => request<DispatchResult>("POST", "/runs", { targets, submit }),
  review: (id: number, state: "approved" | "rejected", comment: string) => request<{ ok: true }>("POST", `/runs/${id}/review`, { state, comment }),
  cancel: (id: number) => request<{ ok: true }>("POST", `/runs/${id}/cancel`),
  records: (id: number) => request<BuildRecord[]>("GET", `/runs/${id}/records`),
  results: (ids: number[]) => request<Record<string, RunResults>>("GET", `/results?runs=${ids.join(",")}`),
  submitBuild: (id: number, target: TargetKey) => request<DispatchResult>("POST", `/runs/${id}/submit`, { target }),
  changes: (id: number) => request<ChangeSet>("GET", `/runs/${id}/changes`),
  rerunFailed: (id: number) => request<{ ok: true }>("POST", `/runs/${id}/rerun-failed`),
  jobLog: async (jobId: number): Promise<string | null> => {
    const res = await fetch(`/api/jobs/${jobId}/logs`, { credentials: "same-origin" });
    if (res.status === 404) return null;
    if (!res.ok) await parse(res);
    return res.text();
  },
  settings: () => request<SettingsStatus>("GET", "/settings"),
  setGitHubToken: (token: string) => request<SettingsStatus>("PUT", "/settings/github-token", { token }),
  setExpoToken: (token: string) => request<SettingsStatus>("PUT", "/settings/expo-token", { token }),
  setAscKey: (body: { keyId: string; issuerId: string; privateKey?: string; path?: string }) => request<SettingsStatus>("PUT", "/settings/asc-key", body),
  setPlayServiceAccount: (body: { json?: string; path?: string }) => request<SettingsStatus>("PUT", "/settings/play-service-account", body),
  clearCredential: (id: string) => request<SettingsStatus>("DELETE", `/settings/${id}`),
  stores: (refresh = false) => request<StoreStatus>("GET", `/stores${refresh ? "?refresh=1" : ""}`),
};

export const jobLogDownloadUrl = (jobId: number) => `/api/jobs/${jobId}/logs?download=1`;
export const artifactDownloadUrl = (artifactId: number) => `/api/artifacts/${artifactId}/download`;
