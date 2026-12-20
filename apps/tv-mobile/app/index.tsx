import { Redirect } from "expo-router";

import { getToken, hasServerUrl } from "@/lib/auth";
import { capsDoneForCurrentServer } from "@/lib/device";

/**
 * Entry gate, as in tv-native: no server → setup, no token → login, no capability profile for this server →
 * the diagnostic, otherwise → the channels.
 */
export default function Index() {
  if (!hasServerUrl()) return <Redirect href="/setup" />;
  if (!getToken()) return <Redirect href="/login" />;
  if (!capsDoneForCurrentServer()) return <Redirect href="/diagnostic" />;
  return <Redirect href="/channels" />;
}
