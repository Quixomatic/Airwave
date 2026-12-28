import { afterEach, describe, expect, test } from "bun:test";

import { type PostgresWorld, registerPostgresWorld } from "./workflow-world";

const WORLD_CACHE = Symbol.for("@workflow/world//cache");
const STUBBED_WORLD_CACHE = Symbol.for("@workflow/world//stubbedCache");
const slots = globalThis as Record<symbol, unknown>;
const POSTGRES_ENV = { WORKFLOW_TARGET_WORLD: "@workflow/world-postgres" };
const fakeWorld = () => ({ specVersion: 1, createQueueHandler: () => () => new Response("ok") }) as unknown as PostgresWorld;

afterEach(() => {
  delete slots[WORLD_CACHE];
  delete slots[STUBBED_WORLD_CACHE];
});

describe("registerPostgresWorld", () => {
  test("does nothing when the workflow engine isn't configured", () => {
    expect(registerPostgresWorld({}, fakeWorld)).toBeUndefined();
    expect(slots[WORLD_CACHE]).toBeUndefined();
    expect(slots[STUBBED_WORLD_CACHE]).toBeUndefined();
  });

  test("registers the bundled world in both SDK slots", () => {
    const world = registerPostgresWorld(POSTGRES_ENV, fakeWorld);
    expect(world).toBeDefined();
    expect(typeof world?.createQueueHandler).toBe("function");
    expect(slots[WORLD_CACHE]).toBe(world);
    expect(slots[STUBBED_WORLD_CACHE]).toBe(world);
  });

  test("registers when only WORKFLOW_ENABLED is set", () => {
    expect(registerPostgresWorld({ WORKFLOW_ENABLED: "1" }, fakeWorld)).toBeDefined();
  });

  test("reuses an already-registered world", () => {
    const first = registerPostgresWorld(POSTGRES_ENV, fakeWorld);
    expect(registerPostgresWorld(POSTGRES_ENV, fakeWorld)).toBe(first);
  });

  test("the workflow SDK resolves the registered world instead of requiring one from disk", async () => {
    const world = registerPostgresWorld(POSTGRES_ENV, fakeWorld);
    const { getWorld, getWorldHandlers } = await import("workflow/runtime");
    expect(getWorld()).toBe(world as never);
    expect(getWorldHandlers().createQueueHandler).toBe(world!.createQueueHandler as never);
  });
});
