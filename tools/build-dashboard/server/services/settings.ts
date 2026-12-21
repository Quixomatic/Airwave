import { REPO_SLUG, WORKFLOWS } from "../../shared/targets";
import type { CredentialStatus, SettingsStatus } from "../../shared/types";
import { GitHubError, REPO_PATH, type GitHub } from "../github";
import type { SecretStore } from "../secrets";

export class SettingsService {
  constructor(
    private secrets: SecretStore,
    private gh: GitHub,
  ) {}

  async status(): Promise<SettingsStatus> {
    return { credentials: [await this.githubStatus()], rateLimit: this.gh.rateLimit };
  }

  /** Verifies the GitHub token can see the repo and the store-builds workflow (Actions: read). */
  private async githubStatus(): Promise<CredentialStatus> {
    const base = {
      id: "github-token",
      label: "GitHub fine-grained token",
      purpose: `Start, watch, approve and cancel runs; download artifacts (${REPO_SLUG} only)`,
    };
    const secret = await this.secrets.get("github-token");
    if (!secret) return { ...base, set: false, source: null, ok: null, detail: "Not set", expiresAt: null };
    try {
      const user = await this.gh.get<{ login: string }>("/user");
      await this.gh.get(`${REPO_PATH}/actions/workflows/${WORKFLOWS.build}`);
      return { ...base, set: true, source: secret.source, ok: true, detail: `Signed in as ${user.login}`, expiresAt: this.gh.tokenExpiresAt };
    } catch (e) {
      const detail = e instanceof GitHubError ? `GitHub said ${e.status}: ${e.message}` : "Could not reach GitHub";
      return { ...base, set: true, source: secret.source, ok: false, detail, expiresAt: this.gh.tokenExpiresAt };
    }
  }

  async setGitHubToken(token: string): Promise<void> {
    if ((await this.secrets.get("github-token"))?.source === "env") {
      throw new GitHubError(409, "BUILD_DASHBOARD_GITHUB_TOKEN is set, and it overrides a saved token. Change or remove it in .env.local, then restart.");
    }
    await this.secrets.set("github-token", token);
    this.gh.clearCache();
  }

  async clearGitHubToken(): Promise<void> {
    await this.secrets.delete("github-token");
    this.gh.clearCache();
  }
}
