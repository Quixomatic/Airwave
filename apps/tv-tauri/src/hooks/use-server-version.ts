import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "../lib/api-fetch";
import { fetchServerVersion, type ServerVersion } from "../lib/server-version";
import { getStoredServerUrl } from "../lib/server-url";

/** The connected server's version, asked once per server per app session — no polling. An unreachable
 *  server isn't cached, so the next visit to the page asks again. */
export function useServerVersion(): ServerVersion | undefined {
  const base = getStoredServerUrl();
  return useQuery({
    queryKey: ["server-version", base],
    queryFn: () => fetchServerVersion(base, (url) => apiFetch(url)),
    staleTime: (q) => (q.state.data?.status === "disconnected" ? 0 : Infinity),
    gcTime: Infinity,
    retry: false,
  }).data;
}
