import { describe, expect, test } from "bun:test";

import { Cache } from "./cache";
import { GitHub } from "./github";
import { memorySecretStore } from "./secrets";
import { RecordsService, parseRecord } from "./services/records";
import { RunsService } from "./services/runs";
import { makeZip } from "./test-zip";

const TOKEN = "github_pat_test_token_value_1234567890";
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));

const appleRecord = {
  target: "apple_tv", app: "tv-native", platform: "ios", profile: "production-tvos", version: "0.17.12", buildNumber: "45",
  sha: "0d4a60ff", file: "apple_tv.ipa", sizeBytes: "38900000", buildMinutes: "20", submit: "not requested", validation: "App Store Connect validation passed",
};
const ipadRecord = { ...appleRecord, target: "ipad", profile: "production", buildNumber: "", file: "ipad.ipa" };

/** A fake GitHub + blob host serving one store-builds run (7) with an Apple TV + iPad artifact. */
function fakeGitHub(opts: { runStatus?: string; expired?: boolean; ranges?: boolean; deleted?: boolean; failBlobAfter?: number } = {}) {
  let blobCalls = 0;
  const zip = makeZip([
    { name: "apple_tv.ipa", data: new Uint8Array(150_000) },
    { name: "apple_tv.json", data: enc(appleRecord), deflate: true },
    { name: "ipad.json", data: enc(ipadRecord) },
  ]);
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (url.endsWith("/actions/runs/7/artifacts?per_page=50")) {
      if (opts.deleted) return Response.json({ artifacts: [] });
      return Response.json({ artifacts: [{ id: 70, name: "store-apple-tv-ipad", size_in_bytes: zip.length, expired: opts.expired ?? false }] });
    }
    if (url.endsWith("/actions/runs/7")) return Response.json({ id: 7, path: ".github/workflows/store-builds.yml", status: opts.runStatus ?? "completed" });
    if (url.endsWith("/actions/artifacts/70/zip")) return new Response(null, { status: 302, headers: { location: "https://blob.example/70" } });
    if (url === "https://blob.example/70") {
      if (opts.failBlobAfter !== undefined && ++blobCalls > opts.failBlobAfter) return new Response("busy", { status: 503 });
      const range = (init?.headers as Record<string, string>).Range ?? "";
      const m = /bytes=(\d+)-(\d+)/.exec(range);
      if (!m || opts.ranges === false) return new Response(zip as unknown as BodyInit);
      return new Response(zip.slice(Number(m[1]), Number(m[2]) + 1) as unknown as BodyInit, { status: 206 });
    }
    if (url.endsWith("/dispatches")) return Response.json({ workflow_run_id: 99, run_url: "x", html_url: "https://github.com/run/99" });
    return Response.json({ message: "Not Found" }, { status: 404 });
  };
  const gh = new GitHub(memorySecretStore({ "github-token": TOKEN }), fetch);
  const cache = new Cache(":memory:");
  const records = new RecordsService(gh, cache);
  return { gh, cache, records, runs: new RunsService(gh, records), calls, opts };
}

describe("build records", () => {
  test("parseRecord turns the string fields into numbers and keeps an empty build number as null", () => {
    expect(parseRecord(ipadRecord, { id: 1, name: "store-x" })?.buildNumber).toBeNull();
    expect(parseRecord(appleRecord, { id: 1, name: "store-x" })).toMatchObject({ target: "apple_tv", buildNumber: 45, sizeBytes: 38900000, buildMinutes: 20 });
    expect(parseRecord({ target: "toString" }, { id: 1, name: "x" })).toBeNull();
  });

  test("reads both records from the artifact with range requests, then serves them from the cache", async () => {
    const { records, calls } = fakeGitHub();
    const first = await records.forRun(7);
    expect(first.map((r) => [r.target, r.buildNumber])).toEqual([["apple_tv", 45], ["ipad", null]]);
    const blobReads = calls.filter((c) => c.url.startsWith("https://blob.example")).length;
    expect(blobReads).toBeGreaterThan(0);
    await records.forRun(7);
    expect(calls.filter((c) => c.url.startsWith("https://blob.example")).length).toBe(blobReads);
  });

  test("still works when the blob host ignores Range", async () => {
    const { records } = fakeGitHub({ ranges: false });
    expect((await records.forRun(7)).length).toBe(2);
  });

  test("a failed entry read caches nothing, so the next call retries", async () => {
    const fake = fakeGitHub({ failBlobAfter: 1 });
    await expect(fake.records.forRun(7)).rejects.toThrow();
    fake.opts.failBlobAfter = undefined;
    expect((await fake.records.forRun(7)).length).toBe(2);
  });

  test("cached records outlive a deleted artifact", async () => {
    const fake = fakeGitHub();
    await fake.records.forRun(7);
    fake.opts.deleted = true;
    fake.gh.clearCache();
    expect((await fake.records.forRun(7)).map((r) => r.target)).toEqual(["apple_tv", "ipad"]);
  });

  test("an expired, uncached artifact has no records", async () => {
    const { records } = fakeGitHub({ expired: true });
    expect(await records.forRun(7)).toEqual([]);
  });
});

describe("submit an earlier build", () => {
  test("dispatches submit-store-build.yml with the run id and target", async () => {
    const { runs, calls } = fakeGitHub();
    expect(await runs.submitBuild(7, "apple_tv")).toEqual({ runId: 99, url: "https://github.com/run/99" });
    const dispatch = calls.find((c) => c.url.endsWith("/dispatches"));
    expect(dispatch?.url).toEndWith("/actions/workflows/submit-store-build.yml/dispatches");
    expect(JSON.parse(String(dispatch?.init?.body))).toEqual({ ref: "main", inputs: { run_id: "7", target: "apple_tv" }, return_run_details: true });
  });

  test("refuses Fire TV, unfinished runs and targets the run didn't build", async () => {
    await expect(fakeGitHub().runs.submitBuild(7, "fire_tv")).rejects.toThrow("can't be submitted");
    await expect(fakeGitHub({ runStatus: "in_progress" }).runs.submitBuild(7, "apple_tv")).rejects.toThrow("hasn't finished");
    await expect(fakeGitHub().runs.submitBuild(7, "android_tv")).rejects.toThrow("no android_tv binary");
    await expect(fakeGitHub({ expired: true }).runs.submitBuild(7, "apple_tv")).rejects.toThrow("no apple_tv binary");
    // Read while live, then GitHub expires it: the cached record must not let the submit through.
    const fake = fakeGitHub();
    await fake.records.forRun(7);
    fake.opts.expired = true;
    fake.gh.clearCache();
    await expect(fake.runs.submitBuild(7, "apple_tv")).rejects.toThrow("no apple_tv binary");
  });
});
