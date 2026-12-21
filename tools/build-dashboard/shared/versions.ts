import { STORE_APPS, type StoreAppId } from "./stores";
import type { StoreStatus } from "./types";

export interface VersionRow {
  key: string;
  appId: StoreAppId;
  label: string;
  icon: "appletv" | "apple" | "android";
  identifier: string;
  appVersion: string | null;
  /** The last build number EAS handed out (the next build gets +1). */
  eas: number | null;
  /** The newest build number the store has, and where. */
  store: number | null;
  storeWhere: string | null;
  /** The newest store build across every listing that shares this counter (Apple TV + iPad). */
  counterStore: number | null;
  /** Targets that take numbers from this counter but never reach this store (Fire TV). */
  offStoreTargets: string | null;
  note: string | null;
}

const num = (s: string | null | undefined) => (s && /^\d+$/.test(s) ? Number(s) : null);
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);

/** One row per store listing: EAS's counter beside the newest build the store holds, flagging a gap. */
export function versionRows(s: StoreStatus): VersionRow[] {
  const rows: VersionRow[] = [];
  for (const app of STORE_APPS) {
    const easFor = (platform: "IOS" | "ANDROID") => num(s.easVersions.items.find((v) => v.appId === app.id && v.platform === platform)?.buildVersion);
    const appleNumbers = (builds: StoreStatus["testflight"]["items"]) => builds.map((b) => num(b.buildNumber)).filter((n): n is number => n !== null);
    // A store that answered with no builds has received none (0); an unavailable one stays unknown (null).
    const counterStore = s.testflight.ok ? (max(appleNumbers(s.testflight.items.filter((b) => b.appId === app.id))) ?? 0) : null;
    for (const platform of app.applePlatforms) {
      const builds = s.testflight.items.filter((b) => b.appId === app.id && b.platform === platform);
      rows.push({
        key: `${app.id}-${platform}`,
        appId: app.id,
        label: `${app.label} · ${platform === "TV_OS" ? "Apple TV" : app.id === "tv-native" ? "iPad" : "iPhone"}`,
        icon: platform === "TV_OS" ? "appletv" : "apple",
        identifier: app.bundleId,
        appVersion: s.appVersions[app.id] ?? null,
        eas: easFor("IOS"),
        store: max(appleNumbers(builds)),
        storeWhere: s.testflight.ok ? "TestFlight" : null,
        counterStore,
        offStoreTargets: null,
        note: app.applePlatforms.length > 1 ? "Apple TV and iPad share this build counter." : null,
      });
    }
    const releases = s.play.items.filter((r) => r.appId === app.id);
    const best = max(releases.flatMap((r) => r.versionCodes));
    // Name the furthest track that has it (production before testing tracks).
    const order = ["production", "beta", "alpha", "internal"];
    const where = releases
      .filter((r) => r.versionCodes.includes(best ?? -1))
      .sort((a, b) => (order.indexOf(a.track) + 99) % 99 - (order.indexOf(b.track) + 99) % 99)[0];
    rows.push({
      key: `${app.id}-android`,
      appId: app.id,
      label: `${app.label} · ${app.id === "tv-native" ? "Android TV" : "Android"}`,
      icon: "android",
      identifier: app.playPackage,
      appVersion: s.appVersions[app.id] ?? null,
      eas: easFor("ANDROID"),
      store: best,
      storeWhere: where ? `Play ${where.track}${s.play.note ? " (older read)" : ""}` : null,
      // An older read (kept after a failed refresh) can't prove a number never arrived, so no gap is judged from it.
      counterStore: s.play.ok && !s.play.note ? (best ?? 0) : null,
      offStoreTargets: app.id === "tv-native" ? "Fire TV" : null,
      note: app.id === "tv-native" ? "Fire TV builds share this versionCode counter but ship outside Play." : null,
    });
  }
  return rows;
}

/**
 * EAS has handed out numbers that no listing sharing the counter has received (built but not uploaded, or failed
 * builds). Apple TV and iPad are judged together, since both take numbers from the same counter.
 */
export const hasGap = (r: VersionRow) => r.eas !== null && r.counterStore !== null && r.eas > r.counterStore;
export const gapSize = (r: VersionRow) => (hasGap(r) ? (r.eas ?? 0) - (r.counterStore ?? 0) : 0);
