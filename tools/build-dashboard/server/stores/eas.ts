import { deadline, storeFail, StoreError, type Fetch } from "./http";

const API = "https://api.expo.dev/graphql";

export interface EasSubmissionRow {
  id: string;
  platform: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
  androidTrack: string | null;
  androidReleaseStatus: string | null;
}

/**
 * Expo's GraphQL API (the one eas-cli uses; undocumented, so every query lives here). Read-only: the remote version
 * counters and eas submit submissions. Local builds never register with EAS, so there's no build list to read.
 */
export class Eas {
  constructor(
    private token: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  private async query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchImpl(API, {
      signal: deadline(),
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) return storeFail("Expo", res);
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length || !body.data) throw new StoreError("Expo", 502, `Expo: ${body.errors?.[0]?.message ?? "no data"}`);
    return body.data;
  }

  async whoami(): Promise<string> {
    const d = await this.query<{ meActor: { __typename: string; username?: string; firstName?: string } | null }>(
      "query { meActor { __typename ... on User { username } ... on Robot { firstName } } }",
    );
    if (!d.meActor) throw new StoreError("Expo", 401, "Expo: the token isn't signed in");
    return d.meActor.username ?? d.meActor.firstName ?? d.meActor.__typename;
  }

  async latestVersion(projectId: string, platform: "IOS" | "ANDROID", applicationIdentifier: string) {
    const d = await this.query<{
      app: { byId: { latestAppVersionByPlatformAndApplicationIdentifier: { storeVersion: string | null; buildVersion: string | null } | null } };
    }>(
      `query LatestAppVersion($appId: String!, $platform: AppPlatform!, $applicationIdentifier: String!) {
        app { byId(appId: $appId) { id latestAppVersionByPlatformAndApplicationIdentifier(platform: $platform, applicationIdentifier: $applicationIdentifier) { storeVersion buildVersion } } }
      }`,
      { appId: projectId, platform, applicationIdentifier },
    );
    return d.app.byId.latestAppVersionByPlatformAndApplicationIdentifier;
  }

  async submissions(projectId: string, limit = 10): Promise<EasSubmissionRow[]> {
    const d = await this.query<{
      app: {
        byId: {
          submissions: {
            id: string;
            platform: string;
            status: string;
            createdAt: string;
            completedAt: string | null;
            error: { message: string | null } | null;
            androidConfig: { track: string | null; releaseStatus: string | null } | null;
          }[];
        };
      };
    }>(
      `query Submissions($appId: String!, $limit: Int!) {
        app { byId(appId: $appId) { id submissions(filter: {}, offset: 0, limit: $limit) {
          id platform status createdAt completedAt error { message } androidConfig { track releaseStatus }
        } } }
      }`,
      { appId: projectId, limit },
    );
    return d.app.byId.submissions.map((s) => ({
      id: s.id,
      platform: s.platform,
      status: s.status,
      createdAt: s.createdAt,
      completedAt: s.completedAt,
      error: s.error?.message ?? null,
      androidTrack: s.androidConfig?.track ?? null,
      androidReleaseStatus: s.androidConfig?.releaseStatus ?? null,
    }));
  }
}
