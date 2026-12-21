import { describe, expect, test } from "bun:test";

import { GitHub } from "./github";
import { memorySecretStore } from "./secrets";
import { RunsService } from "./services/runs";

const TOKEN = "github_pat_test_token_value_1234567890";

function stubFetch(handler: (url: string, init: RequestInit | undefined) => Response) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fn, calls };
}

const header = (init: RequestInit | undefined, name: string) => (init?.headers as Record<string, string> | undefined)?.[name];

describe("GitHub client", () => {
  test("sends If-None-Match and serves the cached body on 304", async () => {
    let n = 0;
    const { fn, calls } = stubFetch(() => (n++ === 0 ? new Response(JSON.stringify({ a: 1 }), { headers: { etag: '"v1"' } }) : new Response(null, { status: 304 })));
    const gh = new GitHub(memorySecretStore({ "github-token": TOKEN }), fn);
    expect(await gh.get<{ a: number }>("/x")).toEqual({ a: 1 });
    expect(await gh.get<{ a: number }>("/x")).toEqual({ a: 1 });
    expect(header(calls[1]?.init, "If-None-Match")).toBe('"v1"');
    expect(header(calls[0]?.init, "Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  test("follows log/artifact redirects without the Authorization header", async () => {
    const { fn, calls } = stubFetch((url) =>
      url.startsWith("https://api.github.com") ? new Response(null, { status: 302, headers: { location: "https://blob.example/log" } }) : new Response("line 1"),
    );
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": TOKEN }), fn));
    expect(await runs.jobLog(42)).toBe("line 1");
    expect(calls[0]?.init?.redirect).toBe("manual");
    expect(header(calls[1]?.init, "Authorization")).toBeUndefined();
  });

  test("a running job's log (404) is null, not an error", async () => {
    const { fn } = stubFetch(() => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }));
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": TOKEN }), fn));
    expect(await runs.jobLog(42)).toBeNull();
  });

  test("dispatch sends main, string inputs and return_run_details", async () => {
    const { fn, calls } = stubFetch(() => new Response(JSON.stringify({ workflow_run_id: 99, run_url: "x", html_url: "https://github.com/run/99" })));
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": TOKEN }), fn));
    expect(await runs.dispatchBuild({ targets: ["apple_tv", "ipad"], submit: false })).toEqual({ runId: 99, url: "https://github.com/run/99" });
    expect(calls[0]?.url).toEndWith("/repos/quixomatic/airwave/actions/workflows/store-builds.yml/dispatches");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      ref: "main",
      inputs: { submit: "false", apple_tv: "true", ipad: "true" },
      return_run_details: true,
    });
  });

  test("review only sends store-release environments the user can approve", async () => {
    const pending = [
      { environment: { id: 7, name: "store-release" }, wait_timer: 0, wait_timer_started_at: null, current_user_can_approve: true, reviewers: [] },
      { environment: { id: 8, name: "other" }, wait_timer: 0, wait_timer_started_at: null, current_user_can_approve: true, reviewers: [] },
    ];
    const { fn, calls } = stubFetch((_, init) => (init?.method === "POST" ? new Response("[]") : new Response(JSON.stringify(pending))));
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": TOKEN }), fn));
    await runs.review(5, "approved", "ok");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ environment_ids: [7], state: "approved", comment: "ok" });
  });
});
