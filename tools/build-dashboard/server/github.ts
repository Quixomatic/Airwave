import { REPO } from "../shared/targets";
import type { RateLimit } from "../shared/types";
import type { SecretStore } from "./secrets";

const API = "https://api.github.com";
export const REPO_PATH = `/repos/${REPO.owner}/${REPO.name}`;

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry {
  etag: string;
  body: unknown;
}

const MAX_CACHE = 400;

/**
 * GitHub REST client. Every GET is conditional (If-None-Match), and a 304 costs nothing against the 5,000/h limit, so
 * the UI can poll every few seconds. The token is read from the secret store per request and never leaves this module.
 */
export class GitHub {
  private cache = new Map<string, CacheEntry>();
  rateLimit: RateLimit | null = null;
  tokenExpiresAt: string | null = null;

  constructor(
    private secrets: SecretStore,
    private fetchImpl: Fetch = fetch,
  ) {}

  clearCache(): void {
    this.cache.clear();
    this.rateLimit = null;
    this.tokenExpiresAt = null;
  }

  private async headers(): Promise<Record<string, string>> {
    const token = await this.secrets.get("github-token");
    if (!token) throw new GitHubError(401, "No GitHub token yet. Add one in Settings.");
    return {
      Authorization: `Bearer ${token.value}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "airwave-build-dashboard",
    };
  }

  private note(res: Response): void {
    const remaining = res.headers.get("x-ratelimit-remaining");
    const limit = res.headers.get("x-ratelimit-limit");
    const reset = res.headers.get("x-ratelimit-reset");
    if (remaining && limit && reset) {
      this.rateLimit = { remaining: Number(remaining), limit: Number(limit), resetAt: new Date(Number(reset) * 1000).toISOString() };
    }
    // Fine-grained PATs report their expiry on every response.
    const expiry = res.headers.get("github-authentication-token-expiration");
    if (expiry) this.tokenExpiresAt = new Date(expiry.replace(" UTC", "Z").replace(" ", "T")).toISOString();
  }

  private async fail(res: Response): Promise<never> {
    let message = res.statusText || `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      /* not JSON */
    }
    throw new GitHubError(res.status, message);
  }

  async get<T = unknown>(path: string): Promise<T> {
    const headers = await this.headers();
    const cached = this.cache.get(path);
    if (cached) headers["If-None-Match"] = cached.etag;
    const res = await this.fetchImpl(API + path, { headers });
    this.note(res);
    if (res.status === 304 && cached) return cached.body as T;
    if (!res.ok) return this.fail(res);
    const body = (await res.json()) as T;
    const etag = res.headers.get("etag");
    if (etag) {
      this.cache.delete(path);
      this.cache.set(path, { etag, body });
      if (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value as string);
    }
    return body;
  }

  async send<T = undefined>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const headers = await this.headers();
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await this.fetchImpl(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    this.note(res);
    if (!res.ok) return this.fail(res);
    if (res.status === 204 || res.headers.get("content-length") === "0") return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /**
   * A byte-range reader over a redirected download (artifact zips), so small files can be pulled out of a large archive.
   * If the blob host ignores Range and sends the whole body, that body is kept and sliced instead. Null on 404/410.
   */
  async rangeReader(path: string): Promise<((start: number, end: number) => Promise<Uint8Array>) | null> {
    const headers = await this.headers();
    const res = await this.fetchImpl(API + path, { headers, redirect: "manual" });
    this.note(res);
    if (res.status === 404 || res.status === 410) return null;
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return this.fail(res);
    let whole: Uint8Array | null = null;
    return async (start, end) => {
      if (whole) return whole.subarray(start, end + 1);
      const blob = await this.fetchImpl(location, { headers: { Range: `bytes=${start}-${end}`, "User-Agent": "airwave-build-dashboard" } });
      if (blob.status === 206) return new Uint8Array(await blob.arrayBuffer());
      if (blob.ok) {
        // The host ignored Range. Buffer the body once, but not an unreasonably large one.
        const length = Number(blob.headers.get("content-length") ?? 0);
        if (length > 1024 * 1024 * 1024) throw new GitHubError(502, "The artifact host ignored Range on a very large file");
        whole = new Uint8Array(await blob.arrayBuffer());
        return whole.subarray(start, end + 1);
      }
      throw new GitHubError(blob.status, "Artifact read failed (" + blob.status + ")");
    };
  }

  /**
   * Endpoints that answer with a 302 to a short-lived blob URL (job logs, artifact zips). The redirect is followed by
   * hand without the Authorization header, so the token never goes to the blob host. Null on 404/410.
   */
  async redirected(path: string): Promise<Response | null> {
    const headers = await this.headers();
    const res = await this.fetchImpl(API + path, { headers, redirect: "manual" });
    this.note(res);
    if (res.status === 404 || res.status === 410) return null;
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new GitHubError(502, "GitHub redirect without a location");
      const blob = await this.fetchImpl(location, { headers: { "User-Agent": "airwave-build-dashboard" } });
      if (blob.status === 404 || blob.status === 410) return null;
      if (!blob.ok) throw new GitHubError(blob.status, "Download failed (" + blob.status + ")");
      return blob;
    }
    if (!res.ok) return this.fail(res);
    return res;
  }
}
