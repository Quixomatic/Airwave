# AGENTS.md — Airwave

Airwave is a self-hostable live-TV app built on Plex. Monorepo: Bun/Hono server,
Postgres/Prisma, tRPC + REST, better-auth. Apps under `apps/*` (server, web, tv-web, tv-native,
tv-tauri, tv-roku, site, desktop, mcp); shared code under `packages/*`. The server runtime is
**Bun**; Node (24) is build tooling only.

## Naming & positioning
- Product name is **Airwave**. The repo/working dir is **ChannelGuide**. Internal
  `channelguide` IDs (DB names, volumes, `CG_ROLE` / `CG_IMAGE`) are intentional — **never
  rename them**.
- Airwave is **source-available** under PolyForm Perimeter. **Never call it "open source."**

## Tooling
- **pnpm only** (never npm/npx/yarn), via corepack (pinned version in `package.json`).
- **Bun** is the server runtime and the runtime for helper scripts.
- Typecheck with **`pnpm check-fast`** (`bun check`). **Never `tsc -b` in `apps/web` or
  `packages/ui`** — it emits `.js` into `src/` and breaks Vite; use `tsc --noEmit`.

## Architecture
- Keep tRPC/REST routers **thin**; business logic lives in
  `packages/api/src/services/<domain>/`.
- Frontend data flows through the single auth-client + tRPC + `apiFetch` chokepoint; thin hooks;
  one context-provider per concern.
- Admin UI is Base UI (base-lyra) shadcn components. Color tokens in `packages/ui` are **oklch
  only** (never hex/rgb/hsl). Inject layout chrome via **React portals**, never setState-driven
  slots.

## Commits, versioning & releases
- **No commit trailers** (no `Co-Authored-By` / `Claude-Session`). Never `--no-verify`. Never
  force-push `main`.
- Versioning is **lockstep across all `apps/*`** via `pnpm version:bump` (+ several non-package
  version files). **Exactly three segments, never a fourth.**
- **Do not bump versions, edit `CHANGELOG.md`, or create a git tag as part of a feature/fix
  PR.** Releases are owned by the maintainer: a `v*` tag triggers the GHCR image build and
  self-host rollout. Patch is the only self-service tier; minor/major is the maintainer's call.

## Before you change these, ask
DB schema/migrations, CI/release workflows, licensing/pricing copy, any `channelguide` internal
ID, or a new server-runtime dependency.
