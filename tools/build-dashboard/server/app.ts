import { randomBytes } from "node:crypto";

import { Hono, type Context } from "hono";
import { z } from "zod";

import { REPO_SLUG, SUBMITTABLE, TARGET_KEYS } from "../shared/targets";
import type { RunResults, Session } from "../shared/types";
import { Cache } from "./cache";
import { GitHub, GitHubError } from "./github";
import { localGuard, securityHeaders } from "./security";
import type { SecretStore } from "./secrets";
import { RecordsService } from "./services/records";
import { RunsService } from "./services/runs";
import { SettingsService } from "./services/settings";
import { StoresService } from "./services/stores";
import type { Fetch } from "./stores/http";
import { SECRETS, type SecretName } from "./secrets";

export interface AppOptions {
  secrets: SecretStore;
  /** Ports whose Host/Origin are accepted: the server's own, plus the Vite dev server's in --dev. */
  ports: number[];
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  csrf?: string;
  /** SQLite cache file; ":memory:" (the default) keeps nothing between starts. */
  cachePath?: string;
}

const id = z.coerce.number().int().positive();
const dispatchBody = z.object({
  targets: z.array(z.enum(TARGET_KEYS as [string, ...string[]])).min(1).max(TARGET_KEYS.length),
  submit: z.boolean(),
});
const submitBody = z.object({ target: z.enum(SUBMITTABLE as [string, ...string[]]) });
const runIds = z
  .string()
  .transform((s) => s.split(",").filter(Boolean).map(Number))
  .pipe(z.array(z.number().int().positive()).max(50));
const reviewBody = z.object({ state: z.enum(["approved", "rejected"]), comment: z.string().max(1000).default("") });
const expoBody = z.object({ token: z.string().trim().min(20).max(400).regex(/^[A-Za-z0-9_-]+$/, "That doesn't look like an Expo access token") });
const ascBody = z
  .object({
    keyId: z.string().trim().regex(/^[A-Z0-9]{8,12}$/, "The Key ID is 10 letters and digits"),
    issuerId: z.string().trim().uuid("The Issuer ID is a UUID"),
    privateKey: z.string().max(4000).optional(),
    path: z.string().max(500).optional(),
  })
  .refine((b) => b.privateKey || b.path, "Paste the .p8 contents or give its path");
const playBody = z.object({ json: z.string().max(8000).optional(), path: z.string().max(500).optional() });
const tokenBody = z.object({ token: z.string().trim().min(20).max(400).regex(/^[A-Za-z0-9_]+$/, "That doesn't look like a GitHub token") });

class BadRequest extends Error {}

/** The request body as JSON, or a 400 when it isn't. */
async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new BadRequest("The request body isn't valid JSON");
  }
}

function fail(c: Context, e: unknown) {
  if (e instanceof BadRequest) return c.json({ error: e.message }, 400);
  if (e instanceof z.ZodError) return c.json({ error: e.issues.map((i) => i.message).join("; ") }, 400);
  if (e instanceof GitHubError) {
    const status = e.status === 401 || e.status === 403 || e.status === 404 || e.status === 409 || e.status === 422 ? e.status : 502;
    return c.json({ error: e.message }, status);
  }
  console.error("[build-dashboard]", e instanceof Error ? e.message : "unknown error");
  return c.json({ error: "Unexpected server error" }, 500);
}

/** The /api routes. Each one validates, then calls one service method (thin routes). */
export function createApp(opts: AppOptions) {
  const csrf = opts.csrf ?? randomBytes(32).toString("base64url");
  const gh = new GitHub(opts.secrets, opts.fetch);
  const cache = new Cache(opts.cachePath ?? ":memory:");
  const records = new RecordsService(gh, cache);
  const stores = new StoresService(opts.secrets, gh, cache, (opts.fetch ?? fetch) as Fetch);
  const runs = new RunsService(gh, records);
  const settings = new SettingsService(opts.secrets, gh, stores);

  const api = new Hono();

  api.get("/session", async (c) => {
    const body: Session = { csrf, repo: REPO_SLUG, githubTokenSet: (await opts.secrets.get("github-token")) !== null };
    return c.json(body);
  });

  api.get("/settings", async (c) => c.json(await settings.status()));
  api.put("/settings/github-token", async (c) => {
    try {
      const { token } = tokenBody.parse(await jsonBody(c));
      await settings.setGitHubToken(token);
      return c.json(await settings.status());
    } catch (e) {
      return fail(c, e);
    }
  });
  api.put("/settings/expo-token", async (c) => {
    try {
      await settings.setExpoToken(expoBody.parse(await jsonBody(c)).token);
      return c.json(await settings.status());
    } catch (e) {
      return fail(c, e);
    }
  });
  api.put("/settings/asc-key", async (c) => {
    try {
      await settings.setAscKey(ascBody.parse(await jsonBody(c)));
      return c.json(await settings.status());
    } catch (e) {
      return fail(c, e);
    }
  });
  api.put("/settings/play-service-account", async (c) => {
    try {
      await settings.setPlayServiceAccount(playBody.parse(await jsonBody(c)));
      return c.json(await settings.status());
    } catch (e) {
      return fail(c, e);
    }
  });
  api.delete("/settings/:name", async (c) => {
    const name = c.req.param("name");
    if (!Object.hasOwn(SECRETS, name)) return c.json({ error: "Unknown credential" }, 404);
    await settings.clear(name as SecretName);
    return c.json(await settings.status());
  });

  api.get("/stores", async (c) => {
    try {
      return c.json(await stores.status(c.req.query("refresh") === "1"));
    } catch (e) {
      return fail(c, e);
    }
  });

  api.get("/runs", async (c) => {
    try {
      return c.json(await runs.list());
    } catch (e) {
      return fail(c, e);
    }
  });
  api.post("/runs", async (c) => {
    try {
      const body = dispatchBody.parse(await jsonBody(c));
      return c.json(await runs.dispatchBuild({ targets: body.targets as (typeof TARGET_KEYS)[number][], submit: body.submit }));
    } catch (e) {
      return fail(c, e);
    }
  });
  api.get("/runs/:id", async (c) => {
    try {
      return c.json(await runs.get(id.parse(c.req.param("id"))));
    } catch (e) {
      return fail(c, e);
    }
  });
  api.post("/runs/:id/review", async (c) => {
    try {
      const body = reviewBody.parse(await jsonBody(c));
      await runs.review(id.parse(c.req.param("id")), body.state, body.comment);
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });
  api.post("/runs/:id/cancel", async (c) => {
    try {
      await runs.cancel(id.parse(c.req.param("id")));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });
  api.post("/runs/:id/rerun-failed", async (c) => {
    try {
      await runs.rerunFailed(id.parse(c.req.param("id")));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });
  api.get("/runs/:id/records", async (c) => {
    try {
      const runId = id.parse(c.req.param("id"));
      if (!(await runs.isStoreRun(runId))) return c.json({ error: "Not a store-builds or submit-store-build run" }, 404);
      return c.json(await records.forRun(runId));
    } catch (e) {
      return fail(c, e);
    }
  });
  // Records, job results and live artifacts for several settled runs at once (the Builds list's per-target outcomes).
  // Runs that fail to load are left out.
  api.get("/results", async (c) => {
    try {
      const ids = runIds.parse(c.req.query("runs") ?? "");
      const out: Record<number, RunResults> = {};
      for (let i = 0; i < ids.length; i += 2) {
        await Promise.all(
          ids.slice(i, i + 2).map(async (runId) => {
            try {
              if (!(await runs.isStoreRun(runId))) return;
              const [recs, jobs, artifacts] = await Promise.all([records.forRun(runId), runs.jobResults(runId), records.artifacts(runId)]);
              out[runId] = { records: recs, jobs, liveArtifactIds: artifacts.filter((a) => !a.expired).map((a) => a.id) };
            } catch {
              /* skip */
            }
          }),
        );
      }
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });
  api.post("/runs/:id/submit", async (c) => {
    try {
      const { target } = submitBody.parse(await jsonBody(c));
      return c.json(await runs.submitBuild(id.parse(c.req.param("id")), target as (typeof SUBMITTABLE)[number]));
    } catch (e) {
      return fail(c, e);
    }
  });
  api.get("/runs/:id/changes", async (c) => {
    try {
      return c.json(await runs.changes(id.parse(c.req.param("id"))));
    } catch (e) {
      return fail(c, e);
    }
  });
  api.get("/jobs/:id/logs", async (c) => {
    try {
      const jobId = id.parse(c.req.param("id"));
      const text = await runs.jobLog(jobId);
      if (text === null) return c.json({ error: "The log is available once the job finishes" }, 404);
      const headers: Record<string, string> = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };
      if (c.req.query("download") === "1") headers["Content-Disposition"] = `attachment; filename="job-${jobId}.log"`;
      return c.body(text, 200, headers);
    } catch (e) {
      return fail(c, e);
    }
  });
  api.get("/artifacts/:id/download", async (c) => {
    try {
      const found = await runs.artifact(id.parse(c.req.param("id")));
      if (!found) return c.json({ error: "This artifact has expired or no longer exists" }, 404);
      const headers = new Headers({
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${found.name.replace(/[^\w.-]/g, "_")}.zip"`,
        "Cache-Control": "no-store",
      });
      const length = found.response.headers.get("content-length");
      if (length) headers.set("Content-Length", length);
      return new Response(found.response.body, { status: 200, headers });
    } catch (e) {
      return fail(c, e);
    }
  });

  const app = new Hono();
  app.use("*", securityHeaders);
  app.use("*", localGuard({ ports: opts.ports, csrf }));
  app.route("/api", api);
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  return { app, csrf };
}
