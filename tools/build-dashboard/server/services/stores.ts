import { PLAY_TRACKS, STORE_APPS, type ApplePlatform, type StoreAppId } from "../../shared/stores";
import type { EasSubmission, EasVersion, PlayRelease, SourceResult, StoreStatus, TestFlightBuild } from "../../shared/types";
import type { Cache } from "../cache";
import { REPO_PATH, type GitHub } from "../github";
import type { SecretStore } from "../secrets";
import { AppStoreConnect, type AscKey } from "../stores/asc";
import { Eas } from "../stores/eas";
import type { Fetch } from "../stores/http";
import { GooglePlay, type PlayKey } from "../stores/play";

const TTL_MS = 60_000;
const NOT_CONFIGURED = "not-configured";

/** Which store builds came from which run: records carry the app, platform and build number. */
function runFor(cache: Cache, app: StoreAppId, platform: "ios" | "android", buildNumber: number, applePlatform?: ApplePlatform): number | null {
  const match = cache.allRecords().find(
    ({ record: r }) =>
      r.app === app &&
      r.platform === platform &&
      r.buildNumber === buildNumber &&
      r.artifactName.startsWith("store-") &&
      // tvOS and iPad share com.airwave.tv's counter: an Apple TV build is the TV_OS one.
      (applePlatform === undefined || (applePlatform === "TV_OS") === (r.target === "apple_tv")),
  );
  return match?.runId ?? null;
}

function parseCredential<T>(value: string, what: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error("The saved " + what + " isn't valid JSON. Save it again in Settings (or fix its environment variable).");
  }
}

async function source<T>(configured: boolean, load: () => Promise<T[]>): Promise<SourceResult<T>> {
  if (!configured) return { ok: false, error: NOT_CONFIGURED, items: [] };
  try {
    return { ok: true, error: null, items: await load() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Unknown error", items: [] };
  }
}

/**
 * Read-only store status: TestFlight builds (App Store Connect), Play track releases, EAS submissions and remote
 * version counters. Each source is optional and fails on its own. Results are cached for a minute.
 */
export class StoresService {
  private cached: { at: number; value: StoreStatus } | null = null;
  private inflight: { gen: number; promise: Promise<StoreStatus> } | null = null;
  /** Bumped by invalidate(), so a load that started before a credential change can't repopulate the cache. */
  private gen = 0;

  constructor(
    private secrets: SecretStore,
    private gh: GitHub,
    private cache: Cache,
    private fetchImpl: Fetch = fetch,
  ) {}

  invalidate(): void {
    this.gen++;
    this.cached = null;
  }

  async status(force = false): Promise<StoreStatus> {
    if (!force && this.cached && Date.now() - this.cached.at < TTL_MS) return this.cached.value;
    const gen = this.gen;
    if (!this.inflight || this.inflight.gen !== gen) {
      const promise = this.load().finally(() => {
        if (this.inflight?.promise === promise) this.inflight = null;
      });
      this.inflight = { gen, promise };
    }
    const value = await this.inflight.promise;
    if (gen === this.gen) this.cached = { at: Date.now(), value };
    return value;
  }

  /** Clients built from one saved value, so a caller can label and check the same credential. */
  ascFrom(value: string): AppStoreConnect {
    return new AppStoreConnect(parseCredential<AscKey>(value, "App Store Connect key"), this.fetchImpl);
  }

  playFrom(value: string): GooglePlay {
    return new GooglePlay(parseCredential<PlayKey>(value, "Play service account"), this.fetchImpl);
  }

  easFrom(value: string): Eas {
    return new Eas(value, this.fetchImpl);
  }

  async asc(): Promise<AppStoreConnect | null> {
    const s = await this.secrets.get("asc-key");
    return s ? this.ascFrom(s.value) : null;
  }

  async play(): Promise<GooglePlay | null> {
    const s = await this.secrets.get("play-service-account");
    return s ? this.playFrom(s.value) : null;
  }

  async eas(): Promise<Eas | null> {
    const s = await this.secrets.get("expo-token");
    return s ? this.easFrom(s.value) : null;
  }

  private async load(): Promise<StoreStatus> {
    // Only presence is checked here; parsing a credential happens inside each source, so a malformed one
    // (e.g. from an env var, which skips Settings validation) fails just its own panel.
    const [hasAsc = false, hasPlay = false, hasEas = false] = await Promise.all((["asc-key", "play-service-account", "expo-token"] as const).map(async (n) => (await this.secrets.get(n)) !== null));
    const [testflight, releases, submissions, versions, appVersions] = await Promise.all([
      source<TestFlightBuild>(hasAsc, async () => {
        const asc = await this.asc();
        const lists = await Promise.all(
          STORE_APPS.flatMap((app) =>
            app.applePlatforms.map(async (platform) =>
              (await asc!.builds(app.ascAppId, platform)).map((b) => ({
                appId: app.id,
                platform,
                ...b,
                runId: /^\d+$/.test(b.buildNumber) ? runFor(this.cache, app.id, "ios", Number(b.buildNumber), platform) : null,
              })),
            ),
          ),
        );
        return lists.flat();
      }),
      source<PlayRelease>(hasPlay, async () => {
        const play = await this.play();
        const lists = await Promise.all(
          STORE_APPS.flatMap((app) =>
            PLAY_TRACKS.map(async (track) =>
              (await play!.releases(app.playPackage, track)).map((r) => ({
                appId: app.id,
                packageName: app.playPackage,
                ...r,
                runIds: [...new Set(r.versionCodes.map((v) => runFor(this.cache, app.id, "android", v)).filter((x): x is number => x !== null))],
              })),
            ),
          ),
        );
        return lists.flat();
      }),
      source<EasSubmission>(hasEas, async () => {
        const eas = await this.eas();
        const lists = await Promise.all(STORE_APPS.map(async (app) => (await eas!.submissions(app.easProjectId)).map((s) => ({ appId: app.id, ...s }))));
        return lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }),
      source<EasVersion>(hasEas, async () => {
        const eas = await this.eas();
        const rows = await Promise.all(
          STORE_APPS.flatMap((app) =>
            (["IOS", "ANDROID"] as const).map(async (platform) => {
              const id = platform === "IOS" ? app.bundleId : app.playPackage;
              const v = await eas!.latestVersion(app.easProjectId, platform, id);
              return { appId: app.id, platform, applicationIdentifier: id, storeVersion: v?.storeVersion ?? null, buildVersion: v?.buildVersion ?? null };
            }),
          ),
        );
        return rows;
      }),
      this.appVersions(),
    ]);
    return { testflight, play: releases, eas: submissions, easVersions: versions, appVersions, fetchedAt: new Date().toISOString() };
  }

  /** The "version" in each app's app.json on main (via GitHub, ETag-cached). */
  private async appVersions(): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    await Promise.all(
      STORE_APPS.map(async (app) => {
        try {
          const f = await this.gh.get<{ content: string }>(`${REPO_PATH}/contents/apps/${app.id}/app.json?ref=main`);
          out[app.id] = (JSON.parse(Buffer.from(f.content, "base64").toString("utf8")) as { expo?: { version?: string } }).expo?.version ?? null;
        } catch {
          out[app.id] = null;
        }
      }),
    );
    return out;
  }
}
