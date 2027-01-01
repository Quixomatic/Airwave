// Tests for review.mjs against a mock GitHub API: node --test .github/review/review.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "review.mjs");
const BOT = "airwave-review[bot]";
const RUN_URL = "https://github.com/o/r/actions/runs/1";
const HEAD = "a".repeat(40);
const TICKS = (n) => "`".repeat(n);

// Serves handler({ method, path, query, body }) => [status, data] and records every request.
async function mockApi(handler) {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const call = { method: req.method, path: url.pathname, query: url.searchParams, body: raw ? JSON.parse(raw) : undefined };
      calls.push(call);
      const [status, data] = handler(call) || [404, { message: "Not Found" }];
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + server.address().port, calls, close: () => new Promise((r) => server.close(r)) };
}

function run(cmd, api, extraEnv = {}, cwd = HERE) {
  const ctx = extraEnv.CTX_DIR || mkdtempSync(join(tmpdir(), "awr-ctx-"));
  const out = join(mkdtempSync(join(tmpdir(), "awr-out-")), "github-output");
  writeFileSync(out, "");
  const env = {
    PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME: process.env.HOME,
    GITHUB_API_URL: api.url, GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://github.com", GITHUB_OUTPUT: out,
    PR_NUMBER: "1", CTX_DIR: ctx, BOT_LOGIN: BOT, RUN_URL, GH_TOKEN: "test", HEAD_SHA: HEAD, TRUSTED_DIR: HERE,
    ...extraEnv,
  };
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, cmd], { env, cwd });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (code) => resolve({ code, stdout, stderr, ctx, output: readFileSync(out, "utf8") }));
  });
}

const ourCheck = (id, extra = {}) => ({ id, name: "Airwave Review", head_sha: HEAD, app: { slug: "airwave-review" }, details_url: RUN_URL, status: "in_progress", ...extra });

// ------------------------------------------------------------ check run hand-over
test("start hands over the check id before a later step fails, and fail closes that check", async () => {
  const api = await mockApi(({ method, path }) => {
    if (method === "POST" && path === "/repos/o/r/check-runs") return [201, { id: 77 }];
    if (path === "/repos/o/r/check-runs/77") return [200, method === "GET" ? ourCheck(77) : {}];
    if (path === "/repos/o/r/issues/1/comments") return [500, { message: "boom" }];
  });
  try {
    const s = await run("start", api);
    assert.equal(s.code, 1, "start should fail on the comments error");
    assert.match(s.output, /^check_run_id<<(\S+)\n77\n\1$/m);

    const f = await run("fail", api, { CHECK_RUN_ID: "77" });
    const patch = api.calls.find((c) => c.method === "PATCH" && c.path === "/repos/o/r/check-runs/77");
    assert.ok(patch, "fail must conclude the check");
    assert.equal(patch.body.status, "completed");
    assert.equal(patch.body.conclusion, "failure");
    assert.equal(f.code, 1, "the walkthrough error still surfaces, after the check is closed");
  } finally { await api.close(); }
});

test("fail finds and closes this run's check when no id was handed over", async () => {
  const others = Array.from({ length: 100 }, (_, i) => ourCheck(1000 + i, { details_url: "https://github.com/o/r/actions/runs/other" }));
  const api = await mockApi(({ method, path, query }) => {
    if (path === "/repos/o/r/commits/" + HEAD + "/check-runs") {
      if (query.get("check_name") !== "Airwave Review") return [400, {}];
      return [200, { check_runs: query.get("page") === "1" ? others : [ourCheck(88, { status: "completed" }), ourCheck(89), ourCheck(90)] }];
    }
    if (method === "PATCH" && ["/repos/o/r/check-runs/89", "/repos/o/r/check-runs/90"].includes(path)) return [200, {}];
    if (path === "/repos/o/r/issues/1/comments") return [200, []];
  });
  try {
    const f = await run("fail", api, { CHECK_RUN_ID: "" });
    assert.equal(f.code, 0, f.stderr);
    const patches = api.calls.filter((c) => c.method === "PATCH");
    assert.deepEqual(patches.map((c) => c.path), ["/repos/o/r/check-runs/90", "/repos/o/r/check-runs/89"]);
    assert.ok(patches.every((p) => p.body.conclusion === "failure"));
  } finally { await api.close(); }
});

test("fail leaves alone a check id that is not this App's check for this commit", async () => {
  const api = await mockApi(({ path }) => {
    if (path === "/repos/o/r/check-runs/5") return [200, ourCheck(5, { app: { slug: "someone-else" } })];
    if (path === "/repos/o/r/commits/" + HEAD + "/check-runs") return [200, { check_runs: [] }];
    if (path === "/repos/o/r/issues/1/comments") return [200, []];
  });
  try {
    const f = await run("fail", api, { CHECK_RUN_ID: "5" });
    assert.equal(f.code, 0, f.stderr);
    assert.equal(api.calls.filter((c) => c.method === "PATCH").length, 0);
  } finally { await api.close(); }
});

test("a dry-run fail records its requests even when the context directory is missing", async () => {
  const api = await mockApi(({ path }) => {
    if (path === "/repos/o/r/check-runs/1") return [404, {}];
    if (path === "/repos/o/r/commits/" + HEAD + "/check-runs") return [200, { check_runs: [] }];
    if (path === "/repos/o/r/issues/1/comments") return [200, [{ id: 9, user: { login: BOT }, body: "<!-- airwave-review:walkthrough -->" }]];
  });
  const ctx = join(mkdtempSync(join(tmpdir(), "awr-ctx-")), "missing");
  try {
    const f = await run("fail", api, { CTX_DIR: ctx, DRY_RUN: "1", CHECK_RUN_ID: "1" });
    assert.equal(f.code, 0, f.stderr);
    assert.match(readFileSync(join(ctx, "dry-run.jsonl"), "utf8"), /"\/repos\/o\/r\/issues\/comments\/9"/);
  } finally { await api.close(); }
});

// ------------------------------------------------------------ fences
const SUGGESTION = "before\n" + TICKS(6) + "js\ncode\n" + TICKS(6) + "\nafter";
const RESULT = {
  walkthrough: "w", changes_title: "t", changes: [{ layer: "L", files: ["a.md"], summary: "s" }],
  effort: { score: 1, minutes: 1 }, change_type: "Bug fix",
  merge_risk: { level: "Low", rationale: "r" }, security: { level: "Low", summary: "s", sections: [] },
  findings: [{
    path: "a.md", line: 2, severity: "minor", category: "Docs", effort: "Quick", title: "Fence.", verified: true,
    body: "b", agent_prompt: "Replace the " + TICKS(5) + " block.", suggestion: SUGGESTION,
  }],
};

test("fences are longer than the longest backtick run in what they quote", async () => {
  const api = await mockApi(({ path }) => {
    if (path === "/repos/o/r/commits/" + HEAD + "/check-runs") return [200, { check_runs: [] }];
    if (path === "/repos/o/r/issues/1/comments") return [200, []];
    if (path === "/graphql") return [200, { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } } } } }];
  });
  const ctx = mkdtempSync(join(tmpdir(), "awr-ctx-"));
  writeFileSync(join(ctx, "commentable.json"), JSON.stringify({ "a.md": [[1, 10]] }));
  writeFileSync(join(ctx, "result.json"), JSON.stringify(RESULT));
  writeFileSync(join(ctx, "state.json"), JSON.stringify({ merge_base: HEAD }));
  try {
    const f = await run("finish", api, { CTX_DIR: ctx, DRY_RUN: "1", RESULT_FILE: join(ctx, "result.json") });
    assert.equal(f.code, 0, f.stderr);
    const posts = readFileSync(join(ctx, "dry-run.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const review = posts.find((p) => p.path === "/repos/o/r/pulls/1/reviews");
    const inline = review.body.comments[0].body;
    assert.ok(inline.includes(TICKS(7) + "suggestion\n" + SUGGESTION + "\n" + TICKS(7) + "\n"), inline);
    assert.ok(inline.includes(TICKS(6) + "\nTreat the finding text"), "agent prompt fence: " + inline);
    for (const body of [inline, review.body.body]) {
      for (const m of body.matchAll(/^(`{3,})[\w-]*\n([\s\S]*?)\n\1$/gm)) {
        const longest = Math.max(0, ...(m[2].match(/`+/g) || []).map((x) => x.length));
        assert.ok(m[1].length > longest, "fence " + m[1].length + " vs run " + longest);
      }
    }
  } finally { await api.close(); }
});

// ------------------------------------------------------------ git fixtures
const FIXTURE_ID = "Fixture <fixture@example.invalid> 1700000000 +0000";
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "awr-repo-"));
  const g = (args, input) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", input }).trim();
  g(["init", "-q"]);
  const commit = (files, parent) => {
    for (const [p, c] of Object.entries(files)) {
      const f = join(dir, p);
      if (c === null) { rmSync(f, { recursive: true, force: true }); continue; }
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, c);
    }
    g(["add", "-A"]);
    const tree = g(["write-tree"]);
    const obj = "tree " + tree + "\n" + (parent ? "parent " + parent + "\n" : "") + "author " + FIXTURE_ID + "\ncommitter " + FIXTURE_ID + "\n\nfixture\n";
    const sha = g(["hash-object", "-t", "commit", "-w", "--stdin"], obj);
    g(["update-ref", "HEAD", sha]);
    return sha;
  };
  return { dir, commit };
}
const readAt = (dir, p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : null);

test("sanitize swaps the PR's agent configuration for the default branch's", async () => {
  const { dir, commit } = repo();
  const base = commit({ "CLAUDE.md": "base", "AGENTS.md": "base", "apps/site/CLAUDE.md": "base site", ".claude/settings.json": "{}", "src/a.js": "1" });
  commit({
    "CLAUDE.md": "pr", "AGENTS.md": null, ".mcp.json": "{}", ".claude/settings.json": "{\"hooks\":1}", ".claude/agents/x.md": "pr",
    "apps/site/CLAUDE.md": "pr site", "apps/x/AGENTS.md": "pr", "apps/x/CLAUDE.local.md": "pr", "apps/x/.claude/settings.json": "pr",
    ".husky/pre-commit": "pr", ".gitmodules": "pr", "apps/y/.claude": "../../payload", "src/a.js": "2",
  }, base);
  const api = await mockApi(() => undefined);
  try {
    const s = await run("sanitize", api, { CONFIG_SHA: base }, dir);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(readAt(dir, "CLAUDE.md"), "base");
    assert.equal(readAt(dir, "AGENTS.md"), "base");
    assert.equal(readAt(dir, "apps/site/CLAUDE.md"), "base site");
    assert.equal(readAt(dir, ".claude/settings.json"), "{}");
    for (const p of [".mcp.json", ".claude/agents/x.md", "apps/x/AGENTS.md", "apps/x/CLAUDE.local.md", "apps/x/.claude/settings.json", "apps/y/.claude", ".husky/pre-commit", ".gitmodules"]) {
      assert.equal(readAt(dir, p), null, p + " should be gone");
    }
    assert.equal(readAt(dir, "src/a.js"), "2", "other files keep the PR's content");
    assert.equal(api.calls.length, 0);
  } finally { await api.close(); }
});

test("sanitize removes everything when the base commit is unavailable", async () => {
  const { dir, commit } = repo();
  commit({ "CLAUDE.md": "pr", "apps/x/AGENTS.md": "pr", "src/a.js": "1" });
  const api = await mockApi(() => undefined);
  try {
    const s = await run("sanitize", api, { CONFIG_SHA: "b".repeat(40) }, dir);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(readAt(dir, "CLAUDE.md"), null);
    assert.equal(readAt(dir, "apps/x/AGENTS.md"), null);
    assert.equal(readAt(dir, "src/a.js"), "1");
  } finally { await api.close(); }
});

// ------------------------------------------------------------ pagination
test("gather reads every page of comments, review threads and thread comments", async () => {
  const { dir, commit } = repo();
  const base = commit({ "a.md": "1\n" });
  const head = commit({ "a.md": "1\n2\n" }, base);
  const finding = (id) => ({ databaseId: id, author: { login: "airwave-review" }, authorAssociation: "NONE", body: "<!-- airwave-review:finding:x --> **Thread " + id + ".**", createdAt: "2026-01-01T00:00:00Z" });
  const reply = (id) => ({ databaseId: id, author: { login: "maintainer" }, authorAssociation: "MEMBER", body: "reply " + id, createdAt: "2026-01-02T00:00:00Z" });
  const thread = (id, comments, next) => ({ id, isResolved: false, isOutdated: false, path: "a.md", line: 2, startLine: null, comments: { pageInfo: { hasNextPage: !!next, endCursor: next || null }, nodes: comments } });
  const humans = Array.from({ length: 100 }, (_, i) => ({ id: i, user: { login: "someone" }, body: "hi" }));
  const api = await mockApi(({ method, path, query, body }) => {
    if (path === "/repos/o/r/pulls/1") return [200, { title: "t", body: "", user: { login: "u" }, draft: false, commits: 1, base: { ref: "main", sha: base }, head: { ref: "x", sha: head } }];
    if (path === "/repos/o/r/issues/1/comments") {
      return [200, query.get("page") === "1" ? humans : [{ id: 500, user: { login: BOT }, body: "<!-- airwave-review:walkthrough -->\n<!-- airwave-review:last-reviewed-sha:" + base + " -->" }]];
    }
    if (method === "POST" && path === "/graphql") {
      const v = body.variables;
      if (body.query.includes("node(id:")) {
        if (v.id === "T1" && v.cc === "c1") return [200, { data: { node: { comments: { pageInfo: { hasNextPage: true, endCursor: "c2" }, nodes: Array.from({ length: 100 }, (_, i) => reply(200 + i)) } } } }];
        if (v.id === "T1" && v.cc === "c2") return [200, { data: { node: { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [reply(999)] } } } }];
        return [500, { message: "unexpected node query " + JSON.stringify(v) }];
      }
      const page = v.c === null
        ? { pageInfo: { hasNextPage: true, endCursor: "t1" }, nodes: [thread("T1", [finding(1)], "c1")] }
        : { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [thread("T2", [finding(2), reply(3)]), thread("H1", [reply(4)], "h1"), { ...thread("R1", [finding(5)], "r1"), isResolved: true }] };
      return [200, { data: { repository: { pullRequest: { reviewThreads: page } } } }];
    }
  });
  try {
    const s = await run("gather", api, { HEAD_SHA: head, TRIGGER: "test" }, dir);
    assert.equal(s.code, 0, s.stderr);
    const threads = JSON.parse(readFileSync(join(s.ctx, "prior-threads.json"), "utf8"));
    assert.deepEqual(threads.map((t) => t.thread_id), ["T1", "T2"]);
    assert.equal(threads[0].comments.length, 102);
    assert.equal(threads[0].comments.at(-1).body, "reply 999");
    const pr = JSON.parse(readFileSync(join(s.ctx, "pr.json"), "utf8"));
    assert.equal(pr.incremental_from, base, "the walkthrough on page 2 of the comments was found");
  } finally { await api.close(); }
});

// ------------------------------------------------------------ Claude token fallback
// Trimmed from real Claude Code 2.1 stream-json output: a subscription at its weekly
// limit, and an invalid OAuth token.
const LIMIT_RUN = [
  { type: "system", subtype: "init", model: "claude-opus-5-5" },
  { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "seven_day", overageStatus: "rejected" } },
  {
    type: "assistant", error: "rate_limit", is_api_error_message: true, api_error_status: 429, api_error: "usage_limit_reached", api_error_type: "rate_limit_error",
    message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "You've hit your weekly limit · resets Jan 2, 6pm (America/New_York) · out of usage credits" }] },
  },
  {
    type: "result", subtype: "success", is_error: true, num_turns: 1, total_cost_usd: 0, terminal_reason: "api_error",
    api_error_status: 429, api_error_type: "rate_limit_error", api_error: "usage_limit_reached",
    result: "You've hit your weekly limit · resets Jan 2, 6pm (America/New_York) · out of usage credits",
  },
];
const AUTH_RUN = [
  { type: "system", subtype: "init", model: "claude-opus-5-5" },
  { type: "system", subtype: "api_retry", attempt: 1, error_status: 401, error: "authentication_failed" },
  {
    type: "assistant", error: "authentication_failed", is_api_error_message: true, api_error_status: 401, api_error_type: "authentication_error",
    message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "Failed to authenticate. API Error: 401 OAuth access token is invalid." }] },
  },
  { type: "result", subtype: "success", is_error: true, num_turns: 1, api_error_status: 401, api_error_type: "authentication_error", result: "Failed to authenticate. API Error: 401 OAuth access token is invalid." },
];

const outputs = (s) => Object.fromEntries([...s.output.matchAll(/^(\w+)<<(\S+)\n([\s\S]*?)\n?\2$/gm)].map((m) => [m[1], m[3]]));

async function limitRun(messages, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "awr-exec-"));
  const file = join(dir, "claude-execution-output.json");
  const sum = join(dir, "summary.md");
  if (messages) writeFileSync(file, JSON.stringify(messages));
  writeFileSync(sum, "");
  const api = await mockApi(() => undefined);
  try {
    const s = await run("limit", api, { EXECUTION_FILE: file, GITHUB_STEP_SUMMARY: sum, CLAUDE_TOKEN: "primary", ...extra });
    assert.equal(api.calls.length, 0, "limit never calls GitHub");
    return { ...s, out: outputs(s), summary: readFileSync(sum, "utf8") };
  } finally { await api.close(); }
}

test("tokens tries the primary, then the fallback only when its secret is set", async () => {
  const api = await mockApi(() => undefined);
  try {
    const cases = [
      [{}, { first: "primary", second: "" }],
      [{ HAS_FALLBACK: "1" }, { first: "primary", second: "fallback" }],
      [{ HAS_FALLBACK: "1", TOKEN_ORDER: "fallback-first" }, { first: "fallback", second: "primary" }],
      [{ TOKEN_ORDER: "fallback-first" }, { first: "primary", second: "" }],
      [{ HAS_FALLBACK: "1", TOKEN_ORDER: "bogus" }, { first: "primary", second: "fallback" }],
    ];
    for (const [env, want] of cases) {
      const s = await run("tokens", api, env);
      assert.equal(s.code, 0, s.stderr);
      assert.deepEqual(outputs(s), want, JSON.stringify(env));
    }
  } finally { await api.close(); }
});

test("a usage limit hands the fallback token to the retry", async () => {
  const s = await limitRun(LIMIT_RUN, { NEXT_TOKEN: "fallback" });
  assert.equal(s.code, 0, s.stderr);
  assert.equal(s.out.retry, "fallback");
  assert.match(s.summary, /\*\*primary\*\* Claude token hit its usage limit; retried once with the \*\*fallback\*\* token/);
});

test("a usage limit is detected from either the result or the assistant message", async () => {
  const onlyResult = LIMIT_RUN.filter((m) => m.type !== "assistant");
  const { api_error_status, api_error_type, api_error, ...bare } = LIMIT_RUN[3];
  const onlyAssistant = [LIMIT_RUN[2], bare];
  for (const messages of [onlyResult, onlyAssistant]) {
    const s = await limitRun(messages, { NEXT_TOKEN: "fallback" });
    assert.equal(s.out.retry, "fallback", JSON.stringify(messages.map((m) => m.type)));
  }
});

test("a usage limit with no fallback token fails without a retry", async () => {
  const s = await limitRun(LIMIT_RUN, { NEXT_TOKEN: "" });
  assert.equal(s.code, 1);
  assert.equal(s.out.retry, undefined);
  assert.match(s.stdout, /no other token is configured \(CLAUDE_CODE_OAUTH_TOKEN_FALLBACK\)/);
  assert.match(s.summary, /no fallback token is configured/);
});

test("the fallback token hitting its limit does not retry with itself", async () => {
  const s = await limitRun(LIMIT_RUN, { CLAUDE_TOKEN: "fallback", NEXT_TOKEN: "fallback" });
  assert.equal(s.code, 1);
  assert.equal(s.out.retry, undefined);
});

test("other failures fail as before, without a retry", async () => {
  const noStructured = [LIMIT_RUN[0], { type: "result", subtype: "success", is_error: false, num_turns: 30, result: "done" }];
  const maxTurns = [LIMIT_RUN[0], { type: "result", subtype: "error_max_turns", is_error: true, num_turns: 121 }];
  const overloaded = [LIMIT_RUN[0], { type: "assistant", error: "overloaded", api_error_status: 529 }, { type: "result", subtype: "success", is_error: true, api_error_status: 529, api_error_type: "overloaded_error" }];
  const limitThenOk = [LIMIT_RUN[2], { type: "result", subtype: "success", is_error: false, num_turns: 2 }];
  for (const [name, messages] of [["auth", AUTH_RUN], ["no structured output", noStructured], ["max turns", maxTurns], ["overloaded", overloaded], ["recovered", limitThenOk], ["no execution file", null], ["not an array", { type: "result" }]]) {
    const s = await limitRun(messages, { NEXT_TOKEN: "fallback" });
    assert.equal(s.code, 1, name);
    assert.equal(s.out.retry, undefined, name);
    assert.match(s.stdout, /for a reason other than a usage limit/, name);
  }
});

test("the review, check and run summary name the token used, never anything else", async () => {
  const api = await mockApi(({ path }) => {
    if (path === "/repos/o/r/commits/" + HEAD + "/check-runs") return [200, { check_runs: [ourCheck(5)] }];
    if (path === "/repos/o/r/issues/1/comments") return [200, []];
    if (path === "/graphql") return [200, { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } } } } }];
  });
  try {
    for (const [token, shown] of [["fallback", "fallback"], ["primary", "primary"], ["sk-ant-oat01-leak", null], ["leak-plain", null]]) {
      const ctx = mkdtempSync(join(tmpdir(), "awr-ctx-"));
      const sum = join(ctx, "summary.md");
      writeFileSync(join(ctx, "commentable.json"), JSON.stringify({ "a.md": [[1, 10]] }));
      writeFileSync(join(ctx, "result.json"), JSON.stringify(RESULT));
      writeFileSync(join(ctx, "state.json"), JSON.stringify({ merge_base: HEAD }));
      const f = await run("finish", api, { CTX_DIR: ctx, DRY_RUN: "1", RESULT_FILE: join(ctx, "result.json"), CLAUDE_TOKEN: token, GITHUB_STEP_SUMMARY: sum });
      assert.equal(f.code, 0, f.stderr);
      const posts = readFileSync(join(ctx, "dry-run.jsonl"), "utf8");
      const walkthrough = JSON.parse(posts.trim().split("\n").find((l) => l.includes("/issues/1/comments"))).body.body;
      const check = JSON.parse(posts.trim().split("\n").find((l) => l.includes("/check-runs/5"))).body.output.summary;
      assert.ok(!posts.includes("leak") && !readFileSync(sum, "utf8").includes("leak"));
      if (shown) {
        assert.match(check, new RegExp("\\*\\*Claude token:\\*\\* " + shown));
        assert.match(walkthrough, new RegExp("Claude Code on the maintainer's plan \\(" + shown + " token\\)"));
        assert.match(walkthrough, new RegExp("\\*\\*Claude token\\*\\*: " + shown));
        assert.match(readFileSync(sum, "utf8"), new RegExp("Reviewed with the \\*\\*" + shown + "\\*\\* Claude token"));
      } else {
        assert.match(check, /\*\*Claude token:\*\* \?/);
        assert.match(walkthrough, /maintainer's plan · Comment/);
      }
    }
  } finally { await api.close(); }
});
