import { deadline, storeFail, StoreError, type Fetch } from "./http";
import { signJwt } from "./jwt";

export interface PlayKey {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

export interface PlayReleaseSummary {
  name: string;
  track: string;
  versionCodes: number[];
  state: string;
}

const API = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";

/** Pulls only what token exchange needs out of a Google service-account key file. */
export function parseServiceAccount(json: string): PlayKey {
  let raw: { type?: string; client_email?: string; private_key?: string; token_uri?: string };
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("That isn't a service-account JSON file");
  }
  if (raw.type !== "service_account" || !raw.client_email || !raw.private_key) throw new Error("That isn't a service-account JSON file");
  // Keep the key body only (no PEM armour or line breaks) so it fits the credential store.
  const body = raw.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s/g, "");
  // The signed assertion only ever goes to Google, whatever the file says.
  return { clientEmail: raw.client_email, privateKey: body, tokenUri: GOOGLE_TOKEN_URI };
}

/** Google Play Developer API, read-only: the releases on each track (no edits are ever created). */
export class GooglePlay {
  private token: { value: string; expires: number } | null = null;

  constructor(
    private key: PlayKey,
    private fetchImpl: Fetch = fetch,
  ) {}

  private async auth(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && this.token.expires - 60 > now) return this.token.value;
    const assertion = await signJwt("RS256", {}, { iss: this.key.clientEmail, scope: SCOPE, aud: GOOGLE_TOKEN_URI, iat: now, exp: now + 3600 }, this.key.privateKey);
    const res = await this.fetchImpl(GOOGLE_TOKEN_URI, {
      signal: deadline(),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
    });
    if (!res.ok) return storeFail("Google sign-in", res);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, expires: now + body.expires_in };
    return body.access_token;
  }

  /** Releases on one track. A track the app doesn't use answers 404, which is an empty list. */
  async releases(packageName: string, track: string): Promise<PlayReleaseSummary[]> {
    const res = await this.fetchImpl(`${API}/applications/${packageName}/tracks/${track}/releases`, {
      signal: deadline(),
      headers: { Authorization: `Bearer ${await this.auth()}` },
    });
    if (res.status === 404) return [];
    if (!res.ok) return storeFail("Google Play", res);
    // A track with no releases answers 200 with an empty body.
    const text = await res.text();
    const body = (text.trim() ? JSON.parse(text) : {}) as {
      releases?: { releaseName?: string; track?: string; activeArtifacts?: { versionCode?: string | number }[]; releaseLifecycleState?: string }[];
    };
    return (body.releases ?? []).map((r) => ({
      name: r.releaseName ?? "",
      track: r.track ?? track,
      versionCodes: (r.activeArtifacts ?? []).map((a) => Number(a.versionCode)).filter((n) => Number.isFinite(n)),
      // The API spells states RELEASE_LIFECYCLE_STATE_DRAFT and so on.
      state: (r.releaseLifecycleState ?? "UNKNOWN").replace(/^RELEASE_LIFECYCLE_STATE_/, ""),
    }));
  }
}

export { StoreError };
