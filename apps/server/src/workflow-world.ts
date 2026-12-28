import { createWorld } from "@workflow/world-postgres";

/**
 * Registers our bundled @workflow/world-postgres world before anything imports the workflow SDK. Import this
 * FIRST in the server entry.
 *
 * The SDK builds its queue handlers when its modules load (`getWorldHandlers()`). With no world registered yet, it
 * falls back to `createRequire(process.cwd())(WORKFLOW_TARGET_WORLD)`. The packaged desktop server runs from a
 * folder with no node_modules, so Bun auto-installed npm's latest @workflow/world-postgres there. 5.x dropped step
 * queues, so every step was rejected with 400 "Missing required headers" and lineups/imports never left their
 * first step (GitHub #162). Registering the world here means nothing is resolved from disk at runtime.
 *
 * The slots are the SDK's own cross-bundle registry (`Symbol.for`), the same ones `setWorld` from
 * "workflow/runtime" writes. That entry point can't be used here: importing it is what triggers the fallback.
 */
const WORLD_CACHE = Symbol.for("@workflow/world//cache");
const STUBBED_WORLD_CACHE = Symbol.for("@workflow/world//stubbedCache");

type WorldSlots = { [WORLD_CACHE]?: unknown; [STUBBED_WORLD_CACHE]?: unknown };

export type PostgresWorld = ReturnType<typeof createWorld>;

export function registerPostgresWorld(
  env: NodeJS.ProcessEnv = process.env,
  create: () => PostgresWorld = createWorld,
): PostgresWorld | undefined {
  if (env.WORKFLOW_ENABLED !== "1" && env.WORKFLOW_TARGET_WORLD !== "@workflow/world-postgres") return undefined;
  const slots = globalThis as WorldSlots;
  const existing = slots[WORLD_CACHE] as PostgresWorld | undefined;
  if (existing) return existing;
  const world = create();
  slots[WORLD_CACHE] = world;
  slots[STUBBED_WORLD_CACHE] = world;
  return world;
}

export const postgresWorld = registerPostgresWorld();
