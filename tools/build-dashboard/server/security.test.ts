import { describe, expect, test } from "bun:test";

import { createApp } from "./app";
import { memorySecretStore } from "./secrets";

const CSRF = "test-csrf-token-value";
const { app } = createApp({ secrets: memorySecretStore(), ports: [5199], csrf: CSRF, fetch: async () => new Response("{}") });

const req = (path: string, init: RequestInit & { host?: string } = {}) =>
  app.request(`http://${init.host ?? "127.0.0.1:5199"}${path}`, { ...init, headers: { host: init.host ?? "127.0.0.1:5199", ...(init.headers as Record<string, string>) } });

describe("local guard", () => {
  test("serves the session to its own host", async () => {
    const res = await req("/api/session");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { csrf: string }).csrf).toBe(CSRF);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  test("rejects a foreign Host (DNS rebinding)", async () => {
    const res = await req("/api/session", { host: "evil.example:5199" });
    expect(res.status).toBe(403);
  });

  test("rejects the right host on another port", async () => {
    expect((await req("/api/session", { host: "127.0.0.1:8080" })).status).toBe(403);
  });

  test("rejects a write without Origin", async () => {
    const res = await req("/api/runs/1/cancel", { method: "POST", headers: { "x-csrf-token": CSRF } });
    expect(res.status).toBe(403);
  });

  test("rejects a write from another origin", async () => {
    const res = await req("/api/runs/1/cancel", { method: "POST", headers: { origin: "https://evil.example", "x-csrf-token": CSRF } });
    expect(res.status).toBe(403);
  });

  test("rejects a write with a wrong CSRF token", async () => {
    const res = await req("/api/runs/1/cancel", { method: "POST", headers: { origin: "http://127.0.0.1:5199", "x-csrf-token": "nope" } });
    expect(res.status).toBe(403);
  });

  test("lets a same-origin write with the token through to the route", async () => {
    // No GitHub token is stored, so the route itself answers 401: the guard let it pass.
    const res = await req("/api/runs/1/cancel", { method: "POST", headers: { origin: "http://localhost:5199", "x-csrf-token": CSRF } });
    expect(res.status).toBe(401);
  });

  test("malformed JSON is a 400, not a 500", async () => {
    const res = await req("/api/runs", { method: "POST", body: "{nope", headers: { origin: "http://127.0.0.1:5199", "x-csrf-token": CSRF, "content-type": "application/json" } });
    expect(res.status).toBe(400);
  });

  test("won't save a token that an env var would shadow", async () => {
    process.env.BUILD_DASHBOARD_GITHUB_TOKEN = "github_pat_from_env_aaaaaaaaaaaaaaaaaaaa";
    try {
      const { osSecretStore } = await import("./secrets");
      const { app: a } = createApp({ secrets: osSecretStore, ports: [5199], csrf: CSRF, fetch: async () => new Response("{}") });
      const res = await a.request("http://127.0.0.1:5199/api/settings/github-token", {
        method: "PUT",
        body: JSON.stringify({ token: "github_pat_new_value_bbbbbbbbbbbbbbbbbbbbbbbb" }),
        headers: { host: "127.0.0.1:5199", origin: "http://127.0.0.1:5199", "x-csrf-token": CSRF, "content-type": "application/json" },
      });
      expect(res.status).toBe(409);
    } finally {
      delete process.env.BUILD_DASHBOARD_GITHUB_TOKEN;
    }
  });

  test("never echoes a stored token", async () => {
    const secrets = memorySecretStore({ "github-token": "github_pat_SECRETSECRETSECRETSECRET" });
    const fetchStub = async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    const { app: a } = createApp({ secrets, ports: [5199], csrf: CSRF, fetch: fetchStub });
    for (const path of ["/api/session", "/api/settings", "/api/runs"]) {
      const res = await a.request(`http://127.0.0.1:5199${path}`, { headers: { host: "127.0.0.1:5199" } });
      expect(await res.text()).not.toContain("SECRETSECRET");
    }
  });
});
