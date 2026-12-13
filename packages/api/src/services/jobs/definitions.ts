import prisma from "@airwave/db";

import type { SyncProgress } from "../media/media-item";
import { getConnectionForRole } from "../agent/config";
import { getLineupRunner } from "../agent/lineup-runner";
import { clearAiGenerated } from "../agent/tools";
import { scanMusicDir } from "../bumper-music/library";
import { getGlobalBumperConfig } from "../bumpers/bumper-config";
import { generateLineup } from "../generator/generate";
import { syncMediaItems } from "../media/sync-media";
import { syncRecentlyAdded } from "../media/sync-recent";
import { syncConnector } from "../remote-access/connector";
import { cloudServiceEnabled, refreshRemoteAccess } from "../remote-access/remote-access";
import { getAppSettings } from "../settings";
import { firstReadySource } from "../sources/readiness";
import { getPlexUser, resolveConnectionUrls } from "../plex/client";
import { reapStaleWatchSessions } from "../playback/sessions";
import { reconcileLibraryHealth, syncLibraries } from "../plex/sync-libraries";
import { withDecryptedToken } from "../plex/token";
import {
  INITIAL_WINDOW_SECONDS,
  extendChannelSchedule,
  generateChannelSchedule,
  repairChannelSchedule,
} from "../schedule/generate";
import { ScheduleBusyError } from "../schedule/lock";

/**
 * How many channels the admin "Build Lineup with AI" button actually constructs.
 *
 * **0 = no cap** — build the whole planned lineup, which is now the default. The cap existed
 * while a per-channel build cost ~215k input tokens; after the planner started authoring
 * filters (so workers verify rather than explore) that fell to ~43k and ~4 steps, making a
 * full lineup roughly a dollar rather than twenty. Set `AI_LINEUP_BUILD_LIMIT` to a small
 * number to go back to sampling — useful when iterating on prompts.
 *
 * Note the real constraint is now WALL CLOCK, not tokens: each channel resolves its filter
 * against Plex (~35s for a large one) twice — once to verify, once to build the schedule.
 */
const DEFAULT_AI_BUILD_LIMIT = 0;

/**
 * Shared dispatcher for the two AI-lineup jobs — a real build and a dry-run preview. Both do the identical
 * setup (readiness + AI-connection + admin checks, limit, settings) and differ only by `dryRun`, which is
 * threaded all the way to the workflow so a preview persists nothing. Returns immediately with a runId; the
 * durable workflow outlives this call.
 */
async function dispatchAiLineup(dryRun: boolean): Promise<void> {
  const runner = getLineupRunner();
  if (!runner) throw new Error("Workflow engine isn't running — set WORKFLOW_ENABLED=1 and restart the server.");

  const source = await firstReadySource(prisma);
  if (!source) throw new Error("Connect a media source and let its metadata sync finish before building an AI lineup.");

  const [planner, worker] = await Promise.all([
    getConnectionForRole(prisma, "planner"),
    getConnectionForRole(prisma, "worker"),
  ]);
  if (!planner || !worker) {
    throw new Error("No AI connection is configured for the lineup — set one up in Settings → AI Assistant.");
  }

  const admin = await prisma.user.findFirst({ where: { role: "admin" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!admin) throw new Error("No admin user found.");

  const raw = process.env.AI_LINEUP_BUILD_LIMIT;
  const limit = raw === undefined ? DEFAULT_AI_BUILD_LIMIT : Number(raw);

  // Forward the concurrency + planner-token settings (the job is the ACTUAL trigger for the admin buttons;
  // the ai.buildLineup mutation is unused — see GitHub #21).
  const settings = await getAppSettings(prisma);

  const { runId } = await runner.start({
    sourceId: source.id,
    userId: admin.id,
    concurrency: settings.channelBuildConcurrency,
    plannerMaxOutputTokens: settings.plannerMaxOutputTokens,
    ...(dryRun ? { dryRun: true } : {}),
    ...(limit > 0 ? { limit } : {}),
  });
  console.log(
    `[jobs] ai-lineup-${dryRun ? "preview" : "build"} dispatched run ${runId}` +
      (dryRun ? " (DRY RUN — creates nothing)" : "") +
      (limit > 0 ? ` (${dryRun ? "previewing" : "building"} ${limit} of the planned lineup)` : " (UNCAPPED — full lineup)"),
  );
}

export type JobInterval = "seconds" | "minutes" | "hours" | "days" | "fixed";

/** Passed to a job's `run` so it can report live progress to the scheduler. */
export type JobContext = { progress: SyncProgress };

/**
 * A background job definition. The name, cadence, and the work live in code; the
 * editable cron schedule + last-run bookkeeping live in the `Job` table. `run`
 * should check `signal.aborted` between units of work so Cancel is cooperative.
 */
export type JobDefinition = {
  id: string;
  name: string;
  /** One-line, human-readable explanation of what the job does (shown on the Jobs page). */
  description: string;
  /**
   * Optional admin route with more detail about this job's work — rendered as a link on the
   * Jobs page. For jobs that only DISPATCH long-running work (the AI lineup build), the
   * interesting output lives elsewhere and the Jobs row alone is a dead end.
   */
  detailHref?: string;
  interval: JobInterval;
  defaultCron: string;
  /** Manual jobs are never auto-scheduled — run-now only (e.g. lineup generation). */
  manual?: boolean;
  run: (signal: AbortSignal, ctx: JobContext) => Promise<void>;
};

const throwIfAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw new Error("Job canceled");
};

// Owner tokens are stored encrypted; decrypt here so every job consumer (token-check,
// connection-refresh, metadata sync) gets a source ready for a Plex call. See services/plex/token.ts.
const enabledSources = async () =>
  (await prisma.mediaSource.findMany({ where: { enabled: true } })).map(withDecryptedToken);

export const JOB_DEFINITIONS: JobDefinition[] = [
  {
    id: "metadata-sync",
    name: "Metadata Sync",
    description:
      "Full refresh of the metadata cache from every connected source — pages all movies and episodes, links episodes to their shows, and flags anything no longer on the server as unavailable.",
    interval: "hours",
    // full refresh + removal detection — every day at 03:00
    defaultCron: "0 0 3 * * *",
    run: async (signal, ctx) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        await syncMediaItems(prisma, source.id, ctx.progress);
      }
    },
  },
  {
    id: "recently-added-scan",
    name: "Recently Added Scan",
    description:
      "Quick incremental scan that pulls only the most-recently-added items from each library, so new content shows up in guides within minutes without a full resync.",
    interval: "minutes",
    // cheap incremental — every 5 minutes
    defaultCron: "0 */5 * * * *",
    run: async (signal, ctx) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        await syncRecentlyAdded(prisma, source.id, ctx.progress);
      }
    },
  },
  {
    id: "library-scan",
    name: "Library Scan",
    description:
      "Re-reads each source's list of libraries (sections), picking up newly-added or removed libraries while preserving your enabled/disabled choices.",
    interval: "days",
    // every day at 04:00
    defaultCron: "0 0 4 * * *",
    run: async (signal) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        await syncLibraries(prisma, source);
      }
    },
  },
  {
    id: "library-health",
    name: "Library Health",
    description:
      "Frequent, lightweight check that each source's libraries still exist on the server. A library that disappears (e.g. deleted in Plex) is auto-disabled after a few failed checks so the heavier jobs don't error on it, and it's turned back on automatically if it reappears. Libraries you disabled by hand are left alone.",
    interval: "minutes",
    // every 15 minutes — a single cheap library-list call per source; grace is 3 consecutive misses
    defaultCron: "0 */15 * * * *",
    run: async (signal) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        await reconcileLibraryHealth(prisma, source);
      }
    },
  },
  {
    id: "schedule-refresh",
    name: "Schedule Refresh",
    description:
      "Tops up each active channel's timeline when it's running low, appending fresh programming at the tail without disturbing what's currently on.",
    interval: "hours",
    // hourly — tops up any channel whose timeline is running low (self-adjusting)
    defaultCron: "0 0 * * * *",
    run: async (signal) => {
      const channels = await prisma.channel.findMany({
        where: { enabled: true },
        select: { id: true },
      });
      for (const channel of channels) {
        throwIfAborted(signal);
        try {
          await extendChannelSchedule(prisma, channel.id, { signal });
        } catch (err) {
          // Another build (admin action / workflow) holds this channel's lock — skip it; the next
          // refresh tick picks it up. Any real error still aborts the run as before.
          if (err instanceof ScheduleBusyError) continue;
          throw err;
        }
      }
    },
  },
  {
    id: "schedule-backfill",
    name: "Schedule Backfill",
    description:
      "Builds the initial schedule for active channels that don't have one yet (e.g. freshly auto-generated), a small batch at a time, then idles once every channel is scheduled.",
    interval: "minutes",
    // every 10 min — build initial schedules for enabled channels that have none
    // yet, a small batch at a time (extend/refresh only tops up existing timelines).
    // Idles once every channel has a schedule; picks up newly-generated channels.
    defaultCron: "0 */10 * * * *",
    run: async (signal, ctx) => {
      // Bigger batch than before: a WINDOWED build (~12h) is cheap, where a full build
      // lays a channel's entire pool — for a big channel that's a ~300-day pass and
      // minutes of work. `schedule-refresh` grows these from the stored cursor, so the
      // whole lineup becomes watchable fast instead of 10 channels per 10 minutes.
      const BATCH = 25;
      const channels = await prisma.channel.findMany({
        where: { enabled: true, scheduleItems: { none: {} } },
        select: { id: true, name: true },
        orderBy: { number: "asc" },
        take: BATCH,
      });
      for (let i = 0; i < channels.length; i++) {
        throwIfAborted(signal);
        ctx.progress({ current: i, total: channels.length, label: channels[i]!.name });
        try {
          await generateChannelSchedule(prisma, channels[i]!.id, {
            windowSeconds: INITIAL_WINDOW_SECONDS,
            signal,
          });
        } catch (err) {
          if (err instanceof ScheduleBusyError) continue; // being built elsewhere — skip quietly
          console.warn(`[jobs] schedule-backfill failed for "${channels[i]!.name}":`, err);
        }
      }
      if (channels.length > 0) {
        console.log(`[jobs] schedule-backfill built ${channels.length} schedule(s)`);
      }
    },
  },
  {
    id: "schedule-bumper-sync",
    name: "Bumper Sync",
    description:
      "Reconciles existing schedules with the current bumper settings — when bumpers are toggled on/off (globally or per channel) or the interstitial break length changes, rebuilds the affected channels a small batch at a time so their timelines match, then idles.",
    interval: "minutes",
    // every 10 min — reconcile a batch of channels whose bumper presence is stale.
    defaultCron: "0 */10 * * * *",
    run: async (signal, ctx) => {
      const BATCH = 10;
      const global = await getGlobalBumperConfig(prisma);
      // Only channels that already have a schedule (the initial build is backfill's job).
      const channels = await prisma.channel.findMany({
        where: { enabled: true, scheduleItems: { some: {} } },
        select: { id: true, name: true, bumperMode: true, bumperRev: true },
        orderBy: { number: "asc" },
      });
      const withBumpers = new Set(
        (
          await prisma.scheduleItem.findMany({
            where: { kind: "BUMPER" },
            distinct: ["channelId"],
            select: { channelId: true },
          })
        ).map((r) => r.channelId),
      );

      // Out of sync when either (a) whether bumpers *should* be present differs from
      // whether they are (toggled on/off, mode changed), or (b) they're present as they
      // should be but the channel was last built under an older config rev — which
      // catches ANY settings change (break-length tiers, threshold, style, …).
      const stale = channels
        .filter((c) => {
          const shouldHave = global.enabled && c.bumperMode !== "OFF";
          if (shouldHave !== withBumpers.has(c.id)) return true;
          return shouldHave && c.bumperRev !== global.rev;
        })
        .slice(0, BATCH);

      for (let i = 0; i < stale.length; i++) {
        throwIfAborted(signal);
        ctx.progress({ current: i, total: stale.length, label: stale[i]!.name });
        try {
          await generateChannelSchedule(prisma, stale[i]!.id, { signal });
        } catch (err) {
          if (err instanceof ScheduleBusyError) continue; // being built elsewhere — skip quietly
          console.warn(`[jobs] schedule-bumper-sync failed for "${stale[i]!.name}":`, err);
        }
      }
      if (stale.length > 0) {
        console.log(`[jobs] schedule-bumper-sync reconciled ${stale.length} channel(s)`);
      }
    },
  },
  {
    id: "ai-lineup-clear",
    name: "Clear AI Lineup",
    description:
      "Deletes every AI-generated channel and package (the 1000+ block). Manual; leaves preset-generated and hand-made channels completely untouched. An AI package that holds hand-made channels is kept as a manual package.",
    interval: "fixed",
    defaultCron: "0 0 0 1 1 *", // manual-only; never auto-fires
    manual: true,
    run: async () => {
      const { channelsDeleted, packagesDeleted, packagesKept } = await clearAiGenerated(prisma, "both");
      console.log(
        `[jobs] ai-lineup-clear removed ${channelsDeleted} channel(s), ${packagesDeleted} package(s)` +
          (packagesKept.length ? `; kept ${packagesKept.length} package(s) holding hand-made channels` : ""),
      );
    },
  },
  {
    id: "ai-lineup-build",
    name: "Build Lineup with AI",
    description:
      "Analyses your library, designs a full AI lineup, and builds it (packages + channels + schedules). DESTRUCTIVE: clears the existing AI lineup first. Runs as a durable background workflow — this job only kicks it off and returns; watch progress and cost on the AI Lineup page.",
    detailHref: "/settings/workflows/ai-lineup",
    interval: "fixed",
    defaultCron: "0 0 0 1 1 *", // manual-only; never auto-fires
    manual: true,
    // DISPATCHER ONLY. The real work is a durable workflow that outlives this call and survives restarts —
    // `start()` returns a runId immediately, so "done" here means "kicked off", not "finished".
    run: () => dispatchAiLineup(false),
  },
  {
    id: "ai-lineup-preview",
    name: "Preview AI Lineup (dry run)",
    description:
      "Runs the full AI lineup planner AND per-channel verification for real, but creates NOTHING — no wipe, no packages, no channels, no schedules. Use it to see what a lineup would build (and which channels it would decline) without touching your existing lineup. Watch the result on the AI Lineup page.",
    detailHref: "/settings/workflows/ai-lineup",
    interval: "fixed",
    defaultCron: "0 0 0 1 1 *", // manual-only; never auto-fires
    manual: true,
    run: () => dispatchAiLineup(true),
  },
  {
    id: "bumper-music-scan",
    name: "Scan Bumper Music",
    description:
      "Scans the bumper-music folder for audio files added directly to the volume and indexes any new ones (so they join the random rotation), flags tracks whose file has gone missing, and clears the flag on any that reappeared. Manual; run it after dropping files into the music volume.",
    interval: "fixed",
    defaultCron: "0 0 0 1 1 *", // manual-only; never auto-fires
    manual: true,
    run: async () => {
      const r = await scanMusicDir(prisma);
      console.log(`[jobs] bumper-music-scan: +${r.added} added, ${r.missing} missing, ${r.total} total`);
    },
  },
  {
    id: "lineup-generate",
    name: "Auto-Generate Lineup",
    description:
      "Auto-generates the full channel lineup from the preset catalog — evaluates each preset against your library and creates the channels it can fill. Manual; run it from the Channels page.",
    interval: "fixed",
    defaultCron: "0 0 0 1 1 *", // manual-only; never auto-fires
    manual: true,
    run: async (signal, ctx) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        await generateLineup(prisma, source.id, { scope: "all", onProgress: ctx.progress });
      }
    },
  },
  {
    id: "schedule-prune",
    name: "Schedule Prune",
    description:
      "Removes schedule slots that have already aired (past a safety buffer) to keep the timeline table lean.",
    interval: "days",
    // every day at 02:00 — drop schedule slots that have already passed
    defaultCron: "0 0 2 * * *",
    run: async () => {
      // Keep a safety buffer past "a couple hours" to never cut a currently-playing
      // long item (a 3h movie that started 2h ago is still on).
      const cutoff = new Date(Date.now() - 6 * 3600 * 1000);
      const { count } = await prisma.scheduleItem.deleteMany({
        where: { startsAt: { lt: cutoff } },
      });
      if (count > 0) console.log(`[jobs] schedule-prune removed ${count} passed slots`);
    },
  },
  {
    id: "schedule-missing-media-repair",
    name: "Missing Media Repair",
    description:
      "When content is removed from the media server (metadata sync flags it unavailable), splices the affected channels' upcoming schedules — re-flows the timeline from the first slot that points at now-gone media, leaving what's on now and the still-valid near-term slots untouched.",
    interval: "hours",
    // hourly at :30 — offset from the other schedule jobs. Removal is detected by the
    // daily metadata sync, so hourly is plenty; the repair itself is a cheap no-op when
    // nothing's broken.
    defaultCron: "0 30 * * * *",
    run: async (signal, ctx) => {
      const BATCH = 10;
      const cutoff = new Date(Date.now() + 5 * 60 * 1000);
      const channels = await prisma.channel.findMany({
        where: {
          enabled: true,
          scheduleItems: {
            some: {
              startsAt: { gte: cutoff },
              OR: [{ mediaItem: { available: false } }, { targetMediaItem: { available: false } }],
            },
          },
        },
        select: { id: true, name: true },
        orderBy: { number: "asc" },
        take: BATCH,
      });
      let repaired = 0;
      for (let i = 0; i < channels.length; i++) {
        throwIfAborted(signal);
        ctx.progress({ current: i, total: channels.length, label: channels[i]!.name });
        try {
          const r = await repairChannelSchedule(prisma, channels[i]!.id, { signal });
          if (r.repaired) repaired++;
        } catch (err) {
          if (err instanceof ScheduleBusyError) continue; // being built elsewhere — skip quietly
          console.warn(`[jobs] missing-media-repair failed for "${channels[i]!.name}":`, err);
        }
      }
      if (repaired > 0) console.log(`[jobs] schedule-missing-media-repair spliced ${repaired} channel(s)`);
    },
  },
  {
    id: "watch-session-reap",
    name: "Watch Session Reaper",
    description:
      "Clears stale watch sessions (no heartbeat for ~1 min — e.g. a closed tab) and stops any Plex transcode they left running, so zombie transcode sessions don't pile up.",
    interval: "minutes",
    defaultCron: "0 */2 * * * *",
    run: async (signal) => {
      // reapStaleWatchSessions stops leftover transcodes AND emits session.ended (+ playback.stopped) so a
      // crashed/disconnected session gets the same closure a clean end would.
      const reaped = await reapStaleWatchSessions(prisma, signal);
      if (reaped > 0) console.log(`[jobs] watch-session-reap cleared ${reaped} stale session(s)`);
    },
  },
  {
    id: "plex-token-check",
    name: "Plex Token Check",
    description:
      "Verifies each source's owner token still works and logs a warning if it's been revoked, so a broken connection is caught early.",
    interval: "days",
    // once a day at 05:00 — verify each source's owner token still works
    defaultCron: "0 0 5 * * *",
    run: async (signal) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        try {
          await getPlexUser(source.clientIdentifier ?? "channelguide-server", source.token);
        } catch {
          console.warn(`[jobs] Plex token check failed for source "${source.name}"`);
        }
      }
    },
  },
  {
    id: "plex-connection-refresh",
    name: "Plex Connection Refresh",
    description:
      "Refreshes each source's current LAN / remote / relay connection URLs from plex.tv, so clients can reach the media server on- or off-network even as its WAN IP changes. Runs hourly.",
    interval: "hours",
    // hourly — plex.tv's /resources reflects the present WAN IP, so this keeps the remote URL
    // fresh for a client that probes local → remote → relay at launch (dynamic-IP safe).
    defaultCron: "0 0 * * * *",
    run: async (signal) => {
      for (const source of await enabledSources()) {
        throwIfAborted(signal);
        if (!source.machineIdentifier) continue;
        try {
          const conns = await resolveConnectionUrls(
            source.clientIdentifier ?? "channelguide-server",
            source.token,
            source.machineIdentifier,
          );
          if (conns)
            await prisma.mediaSource.update({
              where: { id: source.id },
              data: { remoteUrl: conns.remoteUrl, relayUrl: conns.relayUrl },
            });
        } catch {
          console.warn(`[jobs] Plex connection refresh failed for source "${source.name}"`);
        }
      }
    },
  },
  {
    id: "webhook-delivery-prune",
    name: "Webhook Log Cleanup",
    description:
      "Trims the webhook delivery log: removes delivered and permanently-failed attempts older than two weeks so the outbox table can't grow without bound. Pending retries are always kept.",
    interval: "days",
    defaultCron: "0 30 3 * * *",
    run: async () => {
      const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      const { count } = await prisma.webhookDelivery.deleteMany({
        where: { status: { in: ["delivered", "failed"] }, createdAt: { lt: cutoff } },
      });
      if (count > 0) console.log(`[jobs] webhook-delivery-prune removed ${count} old deliveries`);
    },
  },
];

// Only register the Cloud Service sync job when the feature is enabled — otherwise it never appears in the
// Jobs list at all (not just a no-op run), keeping the feature fully dark until AIRWAVE_CLOUD_SERVICE_ENABLED=1.
if (cloudServiceEnabled()) {
  JOB_DEFINITIONS.push({
    id: "remote-access-sync",
    name: "Cloud Service Sync",
    description:
      "While the Cloud Service is on, re-registers with Airwave Cloud every couple of minutes so the pairing stays current — a subdomain changed in the portal (or a reconnect) is picked up.",
    interval: "minutes",
    defaultCron: "0 */2 * * * *",
    run: async () => {
      await refreshRemoteAccess(prisma);
      // Reconcile the tunnel: pick up a newly-bound pairing, or a subdomain/secret change, without a restart.
      await syncConnector(prisma);
    },
  });
}

export const jobDefinition = (id: string): JobDefinition | undefined =>
  JOB_DEFINITIONS.find((d) => d.id === id);
