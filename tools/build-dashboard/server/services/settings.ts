import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_SLUG, WORKFLOWS } from "../../shared/targets";
import { STORE_APPS } from "../../shared/stores";
import type { CredentialStatus, SettingsStatus } from "../../shared/types";
import { GitHubError, REPO_PATH, type GitHub } from "../github";
import type { SecretName, SecretStore } from "../secrets";
import { pemToDer, signJwt } from "../stores/jwt";
import { parseServiceAccount } from "../stores/play";
import type { StoresService } from "./stores";

/** The Play key the EAS submit profiles already use, in the checkout this dashboard runs from. */
export const DEFAULT_PLAY_KEY_PATH = join(import.meta.dir, "..", "..", "..", "..", "apps", "tv-native", "google-play-service-account.json");

const CREDENTIALS: { id: SecretName; label: string; purpose: string }[] = [
  { id: "github-token", label: "GitHub fine-grained token", purpose: `Start, watch, approve and cancel runs; download artifacts (${REPO_SLUG} only)` },
  { id: "expo-token", label: "Expo robot token (Viewer)", purpose: "EAS remote build numbers and eas submit history (read-only)" },
  { id: "asc-key", label: "App Store Connect API key", purpose: "TestFlight builds and their processing state (read-only)" },
  { id: "play-service-account", label: "Google Play service account", purpose: "Releases on each Play track (read-only)" },
];

const message = (e: unknown) => (e instanceof Error ? e.message : "Unknown error");

function readKeyFile(path: string): string {
  if (!existsSync(path)) throw new GitHubError(422, `No file at ${path}`);
  const text = readFileSync(path, "utf8");
  if (text.length > 16_384) throw new GitHubError(422, "That file is too large to be a key");
  return text;
}

export class SettingsService {
  constructor(
    private secrets: SecretStore,
    private gh: GitHub,
    private stores: StoresService,
  ) {}

  async status(): Promise<SettingsStatus> {
    const credentials = await Promise.all(CREDENTIALS.map((c) => this.check(c)));
    return { credentials, rateLimit: this.gh.rateLimit, playKeyFile: existsSync(DEFAULT_PLAY_KEY_PATH) ? DEFAULT_PLAY_KEY_PATH : null };
  }

  /** Verifies one credential against its service. Never returns the value. */
  private async check(c: (typeof CREDENTIALS)[number]): Promise<CredentialStatus> {
    const base = { id: c.id, label: c.label, purpose: c.purpose };
    const secret = await this.secrets.get(c.id);
    if (!secret) return { ...base, set: false, source: null, ok: null, detail: "Not set", expiresAt: null };
    const done = (ok: boolean, detail: string, expiresAt: string | null = null): CredentialStatus => ({ ...base, set: true, source: secret.source, ok, detail, expiresAt });
    try {
      switch (c.id) {
        case "github-token": {
          const user = await this.gh.get<{ login: string }>("/user");
          await this.gh.get(`${REPO_PATH}/actions/workflows/${WORKFLOWS.build}`);
          return done(true, `Signed in as ${user.login}`, this.gh.tokenExpiresAt);
        }
        // Each check uses the value read above, so the identity shown is the one that was verified.
        case "expo-token":
          return done(true, `Signed in as ${await this.stores.easFrom(secret.value).whoami()}`);
        case "asc-key": {
          const name = await this.stores.ascFrom(secret.value).appName(STORE_APPS[1].ascAppId);
          return done(true, `Key ${(JSON.parse(secret.value) as { keyId: string }).keyId} can read ${name}`);
        }
        case "play-service-account": {
          // Only looks at the Submissions page's last read (Play's quota is tiny), so opening Settings makes no Play calls.
          const snap = this.stores.peekPlay(secret.value);
          if (!snap) return { ...base, set: true, source: secret.source, ok: null, detail: "Saved. Checked the next time the Submissions page reads Play (Google allows few reads an hour).", expiresAt: null };
          const email = (JSON.parse(secret.value) as { clientEmail: string }).clientEmail;
          if (snap.items && !snap.error) return done(true, `${email} can read the Play tracks`);
          if (snap.items) return done(true, `${email} can read the Play tracks (last check: ${snap.error})`);
          return done(false, snap.error ?? "Couldn't read Google Play");
        }
      }
    } catch (e) {
      const detail = e instanceof GitHubError ? `GitHub said ${e.status}: ${e.message}` : message(e);
      return done(false, detail, c.id === "github-token" ? this.gh.tokenExpiresAt : null);
    }
  }

  private async save(name: SecretName, value: string): Promise<void> {
    if ((await this.secrets.get(name))?.source === "env") {
      throw new GitHubError(409, `An environment variable overrides the saved ${name}. Change or remove it in .env.local, then restart.`);
    }
    await this.secrets.set(name, value);
    if (name === "github-token") this.gh.clearCache();
    this.stores.invalidate();
  }

  setGitHubToken(token: string): Promise<void> {
    return this.save("github-token", token);
  }

  setExpoToken(token: string): Promise<void> {
    return this.save("expo-token", token);
  }

  /** Takes the .p8 text or a path to it; checks the key can sign before storing it. */
  async setAscKey(input: { keyId: string; issuerId: string; privateKey?: string; path?: string }): Promise<void> {
    const pem = input.privateKey?.trim() || (input.path ? readKeyFile(input.path) : "");
    if (!pem) throw new GitHubError(422, "Paste the .p8 contents or give its path");
    try {
      pemToDer(pem);
      await signJwt("ES256", { kid: input.keyId }, { iss: input.issuerId }, pem);
    } catch {
      throw new GitHubError(422, "That isn't an App Store Connect .p8 private key");
    }
    const compact = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s/g, "");
    await this.save("asc-key", JSON.stringify({ keyId: input.keyId, issuerId: input.issuerId, privateKey: compact }));
  }

  /** Takes the service-account JSON or a path to it (default: the key the EAS submit profiles use). */
  async setPlayServiceAccount(input: { json?: string; path?: string }): Promise<void> {
    const text = input.json?.trim() || readKeyFile(input.path || DEFAULT_PLAY_KEY_PATH);
    let key;
    try {
      key = parseServiceAccount(text);
    } catch (e) {
      throw new GitHubError(422, message(e));
    }
    await this.save("play-service-account", JSON.stringify(key));
  }

  async clear(name: SecretName): Promise<void> {
    await this.secrets.delete(name);
    if (name === "github-token") this.gh.clearCache();
    this.stores.invalidate();
  }
}
