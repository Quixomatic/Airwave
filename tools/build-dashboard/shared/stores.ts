/**
 * The store listings behind each app, for the read-only store status pages. A test checks these against
 * apps/<app>/app.json (EAS project id, bundle id, package) and eas.json.
 */
export const STORE_APPS = [
  {
    id: "tv-native",
    label: "Airwave TV",
    easProjectId: "87ed2fd1-1001-4479-bb16-ca7315c82d90",
    bundleId: "com.airwave.tv",
    ascAppId: "6801608850",
    playPackage: "com.airwave.tv",
    /** App Store Connect platforms this app ships on (Apple TV and iPad share one build counter). */
    applePlatforms: ["TV_OS", "IOS"],
  },
  {
    id: "tv-mobile",
    label: "Airwave Mobile",
    easProjectId: "9c08768a-86c3-45fa-9890-b3ed7019cd58",
    bundleId: "com.airwave.mobile",
    ascAppId: "6849737748",
    playPackage: "com.airwave.mobile",
    applePlatforms: ["IOS"],
  },
] as const;

export type StoreApp = (typeof STORE_APPS)[number];
export type StoreAppId = StoreApp["id"];
export type ApplePlatform = "TV_OS" | "IOS";

export const PLAY_TRACKS = ["internal", "alpha", "beta", "production"] as const;
export const PLAY_TRACK_LABEL: Record<string, string> = {
  internal: "Internal testing",
  alpha: "Closed testing",
  beta: "Open testing",
  production: "Production",
};
export const APPLE_PLATFORM_LABEL: Record<ApplePlatform, string> = { TV_OS: "tvOS", IOS: "iOS / iPadOS" };
