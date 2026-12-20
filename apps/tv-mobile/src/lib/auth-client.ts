// Copied from apps/tv-native/src/lib/auth-client.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import { expoClient } from "@better-auth/expo/client";
import { deviceAuthorizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { getServerUrl, getToken } from "./auth";
import { SyncCredStore } from "./cred-store";

/**
 * The better-auth client — the native equivalent of tv-web's `auth-client.ts`, for the
 * "Log in with a code" device-authorization flow. Same `authClient.device.code/token` API as
 * tv-web, plus `@better-auth/expo` for native session storage (SecureStore) and the deep-link
 * `scheme`.
 *
 * Unlike tv-web (where `SERVER_URL` is known synchronously at module load from localStorage), the
 * native server URL is hydrated asynchronously at startup — so the client is built lazily and
 * rebuilt if the server changes. Callers use `authClient()` at the moment of use, by which point
 * the session is loaded.
 */
function make(url: string) {
  return createAuthClient({
    baseURL: `${url}/api/auth`,
    plugins: [
      expoClient({ scheme: "airwave-mobile", storagePrefix: "cg", storage: SyncCredStore }),
      deviceAuthorizationClient(),
    ],
    // Send the bearer token (the better-auth session token minted by the Plex device-link login, stored in
    // lib/auth) on every authClient call — exactly like tv-web. Without this, `useSession()` hit
    // /api/auth/get-session with no credential, so Settings → User showed "?" / no details. The `/api/v1`
    // REST client already sends this same token; this wires the better-auth client to it too.
    fetchOptions: {
      auth: { type: "Bearer", token: () => getToken() ?? "" },
    },
  });
}

let cached: ReturnType<typeof make> | null = null;
let cachedUrl = "";

export function authClient() {
  const url = getServerUrl();
  if (!cached || cachedUrl !== url) {
    cachedUrl = url;
    cached = make(url || "http://localhost");
  }
  return cached;
}
