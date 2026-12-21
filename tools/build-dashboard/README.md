# Airwave Builds (`tools/build-dashboard`)

A local dashboard for the store pipeline: start `store-builds.yml` runs, approve the `store-release` gate, watch jobs and
step progress, read finished logs and download the binaries. Modelled on expo.dev's Builds page.

**Private tooling.** It lives in `tools/`, not `apps/`, so `version:bump` never touches it and it never ships. It is a
pnpm workspace member (listed by name in `pnpm-workspace.yaml`) only so it can use `@airwave/ui` and `check-fast`.

## Run it

```sh
pnpm build-dashboard          # from the repo root: builds the UI, serves http://127.0.0.1:5199 and opens the browser
```

Then open **Settings** and paste a GitHub fine-grained token:

- Resource owner `quixomatic`, repository access **only** `quixomatic/airwave`, 90-day expiry.
- Repository permissions: **Actions** read and write, **Deployments** read and write, **Contents** read-only.
- Create it as the `store-release` reviewer, so approvals made in the dashboard count as yours.

### Store status (optional, read-only)

The Submissions and Versions pages read the stores directly. Each source is optional, and a missing one only blanks its own panel:

- **Google Play.** Settings → Google Play → *Import from this checkout* reads `apps/tv-native/google-play-service-account.json` (the key the EAS submit profiles use) and stores only `client_email`, the private key and the token URI. The dashboard calls only `tracks.releases.list` and never creates an edit.
- **App Store Connect.** A Team API key with the **Developer** role: paste its Key ID, Issuer ID and the `.p8` (or its path). Used for `GET /v1/builds` (TestFlight processing and beta state).
- **Expo.** A robot token with the **Viewer** role on the quixomatic account. It's used for EAS's remote build counters and `eas submit` history through Expo's GraphQL API. That API is undocumented, so every query lives in `server/stores/eas.ts`.

## Security model

- Binds to `127.0.0.1` only. There is no login; instead every request must carry the dashboard's own `Host`
  (DNS-rebinding guard), and every write needs a matching `Origin` plus a per-launch CSRF token. Responses forbid
  framing.
- Tokens are stored with `Bun.secrets` (Windows Credential Manager) and read only by the Bun server.
  `BUILD_DASHBOARD_GITHUB_TOKEN` in a gitignored `.env.local` overrides the stored one. The UI bundle never contains
  them (`scripts/check-bundle.ts` runs in `check-fast`).
- The dashboard never builds, signs or submits anything itself: it only dispatches the GitHub workflows, which wait for
  the `store-release` approval.

## Develop

```sh
pnpm -F @airwave/build-dashboard dev:server   # API on :5199 (accepts the Vite port too)
pnpm -F @airwave/build-dashboard dev:ui       # Vite on :5198, proxying /api
pnpm -F @airwave/build-dashboard check-fast   # build, typecheck, tests, bundle scan
```

GitHub returns a job's log only after the job finishes, so a running job shows live step status and a link to the live
log on GitHub.
