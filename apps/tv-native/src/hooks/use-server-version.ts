import { useQuery } from "@tanstack/react-query";

import { getServerUrl } from "@/lib/auth";
import { fetchServerVersion, type ServerVersion } from "@/lib/server-version";

/** The connected server's version, asked once per server per app session — no polling. An unreachable
 *  server isn't cached, so the next visit to the page asks again. */
export function useServerVersion(): ServerVersion | undefined {
  const base = getServerUrl();
  return useQuery({
    queryKey: ["server-version", base],
    queryFn: () => fetchServerVersion(base),
    staleTime: (q) => (q.state.data?.status === "disconnected" ? 0 : Infinity),
    gcTime: Infinity,
    retry: false,
  }).data;
}
