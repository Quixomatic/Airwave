import type { ApplePlatform } from "../../shared/stores";
import { deadline, storeFail, type Fetch } from "./http";
import { signJwt } from "./jwt";

export interface AscKey {
  keyId: string;
  issuerId: string;
  privateKey: string;
}

export interface AscBuild {
  version: string;
  buildNumber: string;
  uploadedAt: string | null;
  processingState: string;
  internalState: string | null;
  externalState: string | null;
  expired: boolean;
}

interface Included {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
}

const API = "https://api.appstoreconnect.apple.com/v1";

/** App Store Connect API, read-only: builds and their TestFlight state. */
export class AppStoreConnect {
  private token: { value: string; expires: number } | null = null;

  constructor(
    private key: AscKey,
    private fetchImpl: Fetch = fetch,
  ) {}

  private async auth(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && this.token.expires - 60 > now) return this.token.value;
    const exp = now + 15 * 60;
    const value = await signJwt("ES256", { kid: this.key.keyId }, { iss: this.key.issuerId, iat: now, exp, aud: "appstoreconnect-v1" }, this.key.privateKey);
    this.token = { value, expires: exp };
    return value;
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchImpl(API + path, { signal: deadline(), headers: { Authorization: `Bearer ${await this.auth()}` } });
    if (!res.ok) return storeFail("App Store Connect", res);
    return (await res.json()) as T;
  }

  async appName(appId: string): Promise<string> {
    const r = await this.get<{ data: { attributes: { name: string } } }>(`/apps/${appId}?fields[apps]=name`);
    return r.data.attributes.name;
  }

  async builds(appId: string, platform: ApplePlatform, limit = 10): Promise<AscBuild[]> {
    const q = new URLSearchParams({
      "filter[app]": appId,
      "filter[preReleaseVersion.platform]": platform,
      sort: "-uploadedDate",
      limit: String(limit),
      include: "preReleaseVersion,buildBetaDetail",
      "fields[builds]": "version,uploadedDate,processingState,expired,preReleaseVersion,buildBetaDetail",
      "fields[preReleaseVersions]": "version,platform",
      "fields[buildBetaDetails]": "internalBuildState,externalBuildState",
    });
    const r = await this.get<{
      data: { id: string; attributes: Record<string, unknown>; relationships?: Record<string, { data?: { id: string } | null }> }[];
      included?: Included[];
    }>(`/builds?${q}`);
    const inc = new Map((r.included ?? []).map((i) => [`${i.type}:${i.id}`, i.attributes]));
    return r.data.map((b) => {
      const pre = inc.get(`preReleaseVersions:${b.relationships?.preReleaseVersion?.data?.id}`);
      const beta = inc.get(`buildBetaDetails:${b.relationships?.buildBetaDetail?.data?.id}`);
      return {
        version: String(pre?.version ?? ""),
        buildNumber: String(b.attributes.version ?? ""),
        uploadedAt: (b.attributes.uploadedDate as string | undefined) ?? null,
        processingState: String(b.attributes.processingState ?? "UNKNOWN"),
        internalState: (beta?.internalBuildState as string | undefined) ?? null,
        externalState: (beta?.externalBuildState as string | undefined) ?? null,
        expired: Boolean(b.attributes.expired),
      };
    });
  }
}
