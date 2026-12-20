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

To also compare the installed environment (the hidden hoist, the Expo config and autolinking), record a baseline on
the base checkout with `--save <file>`, then pass `--compare <file>` on your branch.

## Working on it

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
