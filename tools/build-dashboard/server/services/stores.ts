import { createHash } from "node:crypto";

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
/** Google Play's tracks.releases.list quota is about 15 calls per hour per app; a full read is 4 per app. */
export const PLAY_TTL_MS = 20 * 60_000;

/** The last Play read, keyed by a hash of the credential it used. */
export interface PlaySnapshot {
  key: string;
  at: number;
  items: Omit<PlayRelease, "runIds">[] | null;
  error: string | null;
  goodAt: number | null;
}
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
  /** Per credential (by hash), so a read for one key can't overwrite or evict another's throttle and last-good data. */
  private playSnaps = new Map<string, PlaySnapshot>();
  private playInflight = new Map<string, Promise<PlaySnapshot>>();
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

  /**
   * Google Play allows only about 15 tracks.releases.list calls per hour per app, and one read takes 4 (one per
   * track). So Play is read at most every PLAY_TTL_MS, whatever the other sources or Refresh do. On an error (e.g. the
   * quota 403) the last good releases stay on screen with a note, and the next attempt waits out the same interval.
   */
  /** The last Play read for this credential without reading again (Settings uses this; it never spends quota). */
  peekPlay(value: string): PlaySnapshot | null {
    return this.playSnaps.get(createHash("sha256").update(value).digest("hex")) ?? null;
  }

  async playSnapshot(value: string): Promise<PlaySnapshot> {
    const key = createHash("sha256").update(value).digest("hex");
    const current = this.playSnaps.get(key) ?? null;
    if (current && Date.now() - current.at < PLAY_TTL_MS) return current;
    const running = this.playInflight.get(key);
    if (running) return running;
    const promise = (async (): Promise<PlaySnapshot> => {
      const now = Date.now();
      try {
        const play = this.playFrom(value);
        const lists = await Promise.all(
          STORE_APPS.flatMap((app) =>
            PLAY_TRACKS.map(async (track) => (await play.releases(app.playPackage, track)).map((r) => ({ appId: app.id, packageName: app.playPackage, ...r }))),
          ),
        );
        const snap: PlaySnapshot = { key, at: now, items: lists.flat(), error: null, goodAt: now };
        this.playSnaps.set(key, snap);
        return snap;
      } catch (e) {
        const snap: PlaySnapshot = { key, at: now, items: current?.items ?? null, error: e instanceof Error ? e.message : "Unknown error", goodAt: current?.goodAt ?? null };
        this.playSnaps.set(key, snap);
        return snap;
      }
    })().finally(() => {
      if (this.playInflight.get(key) === promise) this.playInflight.delete(key);
    });
    this.playInflight.set(key, promise);
    return promise;
  }

  private async playSource(): Promise<SourceResult<PlayRelease>> {
    const secret = await this.secrets.get("play-service-account");
    if (!secret) return { ok: false, error: NOT_CONFIGURED, items: [] };
    const snap = await this.playSnapshot(secret.value);
    if (!snap.items) return { ok: false, error: snap.error, items: [] };
    const items = snap.items.map((r) => ({
      ...r,
      runIds: [...new Set(r.versionCodes.map((v) => runFor(this.cache, r.appId, "android", v)).filter((x): x is number => x !== null))],
    }));
    const asOf = snap.goodAt ? new Date(snap.goodAt).toISOString() : null;
    return { ok: true, error: null, items, asOf, note: snap.error ? `${snap.error} Showing the last releases read.` : null };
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
      this.playSource(),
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
