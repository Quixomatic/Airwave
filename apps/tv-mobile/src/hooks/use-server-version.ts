// Copied from apps/tv-native/src/hooks/use-server-version.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { useQuery } from "@tanstack/react-query";

import { getServerUrl } from "@/lib/auth";
import { fetchServerVersion, type ServerVersion } from "@/lib/server-version";

/** The connected server's version, asked once per server per app session — no polling. An unreachable
 *  server isn't cached, so the next visit to the page asks again. */
export function useServerVersion(): ServerVersion | undefined {
  const base = getServerUrl();
  const q = useQuery({
    queryKey: ["server-version", base],
    queryFn: () => fetchServerVersion(base),
    staleTime: (query) => (query.state.data?.status === "disconnected" ? 0 : Infinity),
    gcTime: Infinity,
    retry: false,
  });
  // A retry of an unreachable server shows "Checking…" again rather than the previous "Not connected".
  return q.isFetching ? undefined : q.data;
}
