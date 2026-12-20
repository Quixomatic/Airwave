# tv-mobile

Airwave for iPhone and Android phones (com.airwave.mobile): the portrait aurora guide with a docked player, and a
landscape full-screen player. It's a separate Expo app on **stock React Native**. It lives next to apps/tv-native,
which runs the react-native-tvos fork for iPad, Apple TV, Android TV and Fire TV.

## It must never change tv-native

tv-mobile is **its own pnpm workspace**, with its own pnpm-workspace.yaml and pnpm-lock.yaml. The repo root's
workspace excludes it. If both apps shared one pnpm graph, peer-dependent packages that are keyed only by
`expo@<version>` (expo-keep-awake, expo-manifests and others) would collapse onto a single expo variant. tv-native
would then resolve stock react-native through them, and the hidden react-native hoist would flip away from the
fork. Shared packages such as `@airwave/mpv-player` come in as `file:` dependencies: an installed copy whose peers
resolve to this app's react-native.

Before opening a PR that touches this app, a shared package or the root config, run:

```sh
pnpm check:tv-native-isolation
```

To also compare the installed environment (the hidden hoist, the Expo config and autolinking):

1. In a checkout of the base commit, after `pnpm install`, copy `scripts/check-tv-native-isolation.ts` and
   `scripts/tv-native-closure.ts` from your branch into its `scripts/` folder (the checker resolves paths from its
   own location, so it has to run from inside the base checkout).
2. Run `bun scripts/check-tv-native-isolation.ts --save <baseline.json> --skip-tests` there. Keep the file
   somewhere outside both checkouts.
3. On your branch, after `pnpm install`, run `pnpm check:tv-native-isolation --compare <baseline.json>`.

## Working on it

- Shared logic (the API client, auth, the live-channel player clock, subtitle and audio prefs, the bumper card) is
  **copied** from tv-native, and each copied file's first line names its source and the commit it came from. Fixing
  one of those files in tv-native? Port the fix to the copy too.

- Install: `pnpm install:mobile` (or `pnpm install` in this folder). The root `pnpm install` doesn't cover it.
- After changing `packages/mpv-player`, run `pnpm install:mobile` again to refresh the `file:` copy.
- Typecheck: `pnpm check:mobile`.
- Dev server: `pnpm -C apps/tv-mobile dev`, on port 8082 so it can run next to tv-native's 8081.
- EAS profiles:
  - `production`: TestFlight and the Play internal track, used for device testing (`pnpm build:mobile-ios` / `build:mobile-android`).
  - `preview-android`: an internal APK for sideloading (`pnpm build:mobile-apk`).
  - `development`: a dev client, for local work only.
- The EAS project, the App Store Connect record and the Play Console app for com.airwave.mobile have to exist before
  the first build. The EAS projectId then goes into app.json.
