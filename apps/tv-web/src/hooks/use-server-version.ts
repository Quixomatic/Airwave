import { useQuery } from "@tanstack/react-query";

import { SERVER_URL } from "../lib/auth-client";
import { fetchServerVersion, type ServerVersion } from "../lib/server-version";

/** The connected server's version, asked once per server per app session — no polling. An unreachable
 *  server isn't cached, so the next visit to the page asks again. */
export function useServerVersion(): ServerVersion | undefined {
  const base = SERVER_URL;
  const q = useQuery({
    queryKey: ["server-version", base],
    queryFn: () => fetchServerVersion(base),
    staleTime: (query) => (query.state.data?.status === "disconnected" ? 0 : Infinity),
    gcTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  // A retry of an unreachable server shows "Checking…" again rather than the previous "Not connected".
  return q.isFetching ? undefined : q.data;
}
