/**
 * The six store targets, mirroring .github/scripts/eas-store.sh and the store-builds.yml inputs (a test keeps them in
 * sync). Keys are the workflow input names.
 */
export const TARGETS = {
  android_phone: { label: "Android phone", app: "tv-mobile", platform: "android", profile: "production", ext: "aab", icon: "android", ships: "Google Play internal (draft)" },
  ios_phone: { label: "iOS phone", app: "tv-mobile", platform: "ios", profile: "production", ext: "ipa", icon: "apple", ships: "TestFlight" },
  android_tv: { label: "Android TV", app: "tv-native", platform: "android", profile: "production-androidtv", ext: "aab", icon: "android", ships: "Google Play internal (draft)" },
  fire_tv: { label: "Fire TV", app: "tv-native", platform: "android", profile: "production-firetv", ext: "apk", icon: "amazon", ships: "Artifact only (manual Amazon upload)" },
  ipad: { label: "iPad", app: "tv-native", platform: "ios", profile: "production", ext: "ipa", icon: "apple", ships: "TestFlight" },
  apple_tv: { label: "Apple TV", app: "tv-native", platform: "ios", profile: "production-tvos", ext: "ipa", icon: "appletv", ships: "TestFlight" },
} as const;

export type TargetKey = keyof typeof TARGETS;
export type Target = (typeof TARGETS)[TargetKey];
export type TargetIcon = Target["icon"];

export const TARGET_KEYS = Object.keys(TARGETS) as TargetKey[];

export const isTargetKey = (value: string): value is TargetKey => Object.hasOwn(TARGETS, value);

/** Targets the submit-store-build workflow accepts (Fire TV has no automated store). */
export const SUBMITTABLE: TargetKey[] = ["android_phone", "ios_phone", "android_tv", "ipad", "apple_tv"];

/** store-builds.yml's build job names (matrix.name) and the targets each one builds. */
export const JOB_TARGETS: Record<string, TargetKey[]> = {
  "Android phone": ["android_phone"],
  "iOS phone": ["ios_phone"],
  "Android TV": ["android_tv"],
  "Fire TV": ["fire_tv"],
  "Apple TV, then iPad": ["apple_tv", "ipad"],
  "Apple TV": ["apple_tv"],
  iPad: ["ipad"],
};

export const REPO = { owner: "quixomatic", name: "airwave" } as const;
export const REPO_SLUG = `${REPO.owner}/${REPO.name}`;
export const WORKFLOWS = { build: "store-builds.yml", submit: "submit-store-build.yml" } as const;
export type WorkflowKind = keyof typeof WORKFLOWS;
/** Runs listed per workflow (one page of GitHub's runs list). */
export const RUNS_PER_WORKFLOW = 30;
/** The environment both workflows wait on. Its deployment branch policy allows main only. */
export const ENVIRONMENT = "store-release";
export const DEPLOY_REF = "main";
