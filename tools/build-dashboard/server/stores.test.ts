import { describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { displayState } from "../shared/status";
import { STORE_APPS } from "../shared/stores";
import type { BuildRecord, StoreStatus } from "../shared/types";
import { hasGap, versionRows } from "../shared/versions";
import { Cache } from "./cache";
import { GitHub } from "./github";
import { memorySecretStore } from "./secrets";
import { SettingsService } from "./services/settings";
import { RunsService } from "./services/runs";
import { StoresService } from "./services/stores";
import { AppStoreConnect } from "./stores/asc";
import { Eas } from "./stores/eas";
import { signJwt } from "./stores/jwt";
import { GooglePlay, parseServiceAccount } from "./stores/play";

const b64url = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

async function pkcs8Pem(alg: "ES256" | "RS256") {
  const pair = (await crypto.subtle.generateKey(
    alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  return { pem: `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`, pair };
}

async function verifies(jwt: string, alg: "ES256" | "RS256", key: CryptoKey) {
  const [h, c, s] = jwt.split(".");
  return crypto.subtle.verify(alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" }, key, Buffer.from(s!, "base64url"), new TextEncoder().encode(`${h}.${c}`));
}

describe("JWT signing", () => {
  for (const alg of ["ES256", "RS256"] as const) {
    test(`${alg} tokens verify with the matching public key`, async () => {
      const { pem, pair } = await pkcs8Pem(alg);
      const jwt = await signJwt(alg, { kid: "K" }, { iss: "me" }, pem);
      expect(b64url(jwt.split(".")[0]!)).toEqual({ kid: "K", alg, typ: "JWT" });
      expect(await verifies(jwt, alg, pair.publicKey)).toBe(true);
    });
  }
});

describe("App Store Connect client", () => {
  test("maps builds with their pre-release version and beta state", async () => {
    const { pem } = await pkcs8Pem("ES256");
    let auth = "";
    let url = "";
    const asc = new AppStoreConnect({ keyId: "ABCDE12345", issuerId: "issuer", privateKey: pem }, async (u, init) => {
      url = u;
      auth = (init?.headers as Record<string, string>).Authorization ?? "";
      return Response.json({
        data: [{ id: "b1", attributes: { version: "45", uploadedDate: "2026-12-21T05:00:00Z", processingState: "VALID", expired: false }, relationships: { preReleaseVersion: { data: { id: "p1" } }, buildBetaDetail: { data: { id: "d1" } } } }],
        included: [
          { type: "preReleaseVersions", id: "p1", attributes: { version: "0.17.13", platform: "TV_OS" } },
          { type: "buildBetaDetails", id: "d1", attributes: { internalBuildState: "IN_BETA_TESTING", externalBuildState: "READY_FOR_BETA_SUBMISSION" } },
        ],
      });
    });
    expect(await asc.builds("6801608850", "TV_OS")).toEqual([
      { version: "0.17.13", buildNumber: "45", uploadedAt: "2026-12-21T05:00:00Z", processingState: "VALID", internalState: "IN_BETA_TESTING", externalState: "READY_FOR_BETA_SUBMISSION", expired: false },
    ]);
    expect(decodeURIComponent(url)).toContain("filter[preReleaseVersion.platform]=TV_OS");
    const claims = b64url(auth.replace("Bearer ", "").split(".")[1]!);
    expect(claims).toMatchObject({ iss: "issuer", aud: "appstoreconnect-v1" });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(20 * 60);
  });
});

describe("Google Play client", () => {
  test("keeps only the fields token exchange needs", () => {
    const key = parseServiceAccount(JSON.stringify({ type: "service_account", client_email: "sa@x.iam", private_key: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n", private_key_id: "secret-id", project_id: "p" }));
    expect(key).toEqual({ clientEmail: "sa@x.iam", privateKey: "AAAA", tokenUri: "https://oauth2.googleapis.com/token" });
    // A file can't redirect the signed assertion elsewhere.
    const evil = parseServiceAccount(JSON.stringify({ type: "service_account", client_email: "sa@x.iam", private_key: "AAAA", token_uri: "https://evil.example/token" }));
    expect(evil.tokenUri).toBe("https://oauth2.googleapis.com/token");
    expect(() => parseServiceAccount("{}")).toThrow("service-account");
  });

  test("exchanges a JWT for a token, then reads track releases (404 = none)", async () => {
    const { pem } = await pkcs8Pem("RS256");
    const calls: string[] = [];
    const play = new GooglePlay({ clientEmail: "sa@x.iam", privateKey: pem, tokenUri: "https://evil.example/token" }, async (u, init) => {
      calls.push(`${init?.method ?? "GET"} ${u}`);
      expect(init?.signal).toBeDefined();
      if (u === "https://oauth2.googleapis.com/token") {
        expect(String(init?.body)).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
        return Response.json({ access_token: "ya29.x", expires_in: 3600 });
      }
      if (u.endsWith("/tracks/beta/releases")) return Response.json({ error: { message: "nope" } }, { status: 404 });
      // Real responses: an unused track is 200 with an empty body, and states carry a long prefix.
      if (u.endsWith("/tracks/alpha/releases")) return new Response("", { status: 200 });
      return Response.json({ releases: [{ releaseName: "4 (0.17.11)", track: "internal", activeArtifacts: [{ versionCode: "4" }], releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_DRAFT" }] });
    });
    expect(await play.releases("com.airwave.mobile", "internal")).toEqual([{ name: "4 (0.17.11)", track: "internal", versionCodes: [4], state: "DRAFT" }]);
    expect(await play.releases("com.airwave.mobile", "beta")).toEqual([]);
    expect(await play.releases("com.airwave.mobile", "alpha")).toEqual([]);
    expect(calls.filter((c) => c.includes("oauth2")).length).toBe(1);
    expect(calls.some((c) => c.includes("/edits"))).toBe(false);
  });
});

describe("EAS client", () => {
  test("sends variables and surfaces GraphQL errors", async () => {
    const bodies: { query: string; variables: Record<string, unknown> }[] = [];
    const eas = new Eas("robot-token", async (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) return Response.json({ data: { app: { byId: { latestAppVersionByPlatformAndApplicationIdentifier: { storeVersion: "0.17.13", buildVersion: "45" } } } } });
      return Response.json({ errors: [{ message: "Entity not authorized" }] });
    });
    expect(await eas.latestVersion("pid", "IOS", "com.airwave.tv")).toEqual({ storeVersion: "0.17.13", buildVersion: "45" });
    expect(bodies[0]?.variables).toEqual({ appId: "pid", platform: "IOS", applicationIdentifier: "com.airwave.tv" });
    await expect(eas.submissions("pid")).rejects.toThrow("Entity not authorized");
  });
});

describe("store status", () => {
  const gh = (fetchImpl: (u: string) => Promise<Response>) => new GitHub(memorySecretStore({ "github-token": "github_pat_x_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), fetchImpl);

  test("unconfigured sources say so, and one failing source doesn't hide the rest", async () => {
    const appJson = (v: string) => Response.json({ content: Buffer.from(JSON.stringify({ expo: { version: v } })).toString("base64") });
    const fetchImpl = async (u: string) => {
      if (u.includes("/contents/apps/")) return appJson("0.17.13");
      if (u.includes("api.expo.dev")) return Response.json({ errors: [{ message: "Expo is down" }] });
      return Response.json({}, { status: 500 });
    };
    const stores = new StoresService(memorySecretStore({ "expo-token": "robot" }), gh(fetchImpl), new Cache(":memory:"), fetchImpl);
    const s = await stores.status();
    expect(s.testflight).toEqual({ ok: false, error: "not-configured", items: [] });
    expect(s.play.error).toBe("not-configured");
    expect(s.eas.ok).toBe(false);
    expect(s.eas.error).toContain("Expo is down");
    expect(s.appVersions).toEqual({ "tv-native": "0.17.13", "tv-mobile": "0.17.13" });
  });

  test("links a TestFlight build to the run whose record has that build number", async () => {
    const { pem } = await pkcs8Pem("ES256");
    const cache = new Cache(":memory:");
    const record = (target: "apple_tv" | "ipad", n: number): BuildRecord => ({
      target, app: "tv-native", platform: "ios", profile: "", version: "0.17.13", buildNumber: n, sha: "", file: "", sizeBytes: null, buildMinutes: null, submit: "", validation: null, artifactId: n, artifactName: "store-apple-tv-ipad",
    });
    cache.saveRecords(1, 777, [record("apple_tv", 45), record("ipad", 46)]);
    const fetchImpl = async (u: string) => {
      if (u.includes("api.appstoreconnect.apple.com")) {
        const tv = decodeURIComponent(u).includes("platform]=TV_OS");
        const n = tv ? "45" : "46";
        return Response.json({ data: u.includes("6801608850") ? [{ id: n, attributes: { version: n, processingState: "VALID" } }] : [] });
      }
      return Response.json({}, { status: 404 });
    };
    const stores = new StoresService(memorySecretStore({ "asc-key": JSON.stringify({ keyId: "K", issuerId: "I", privateKey: pem }) }), gh(fetchImpl), cache, fetchImpl);
    const builds = (await stores.status()).testflight.items;
    expect(builds.map((b) => [b.platform, b.buildNumber, b.runId])).toEqual([
      ["TV_OS", "45", 777],
      ["IOS", "46", 777],
    ]);
  });
});

describe("settings for store credentials", () => {
  const settings = (secrets = memorySecretStore()) => {
    const gh = new GitHub(secrets, async () => Response.json({}));
    return { secrets, svc: new SettingsService(secrets, gh, new StoresService(secrets, gh, new Cache(":memory:"))) };
  };

  test("imports a Play key file and stores only the needed fields", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bd-"));
    const path = join(dir, "sa.json");
    const { pem } = await pkcs8Pem("RS256");
    writeFileSync(path, JSON.stringify({ type: "service_account", client_email: "sa@x.iam", private_key: pem, private_key_id: "kid-secret", project_id: "p" }));
    const { secrets, svc } = settings();
    await svc.setPlayServiceAccount({ path });
    const stored = JSON.parse((await secrets.get("play-service-account"))!.value);
    expect(Object.keys(stored).sort()).toEqual(["clientEmail", "privateKey", "tokenUri"]);
    expect(JSON.stringify(stored)).not.toContain("kid-secret");
    expect(JSON.stringify(stored).length).toBeLessThan(2500);
  });

  test("rejects an App Store Connect key that isn't a P-256 private key", async () => {
    const { svc } = settings();
    await expect(svc.setAscKey({ keyId: "ABCDE12345", issuerId: "i", privateKey: "not a key" })).rejects.toThrow(".p8");
    const { pem } = await pkcs8Pem("ES256");
    await svc.setAscKey({ keyId: "ABCDE12345", issuerId: "i", privateKey: pem });
  });
});

describe("store listings match the apps", () => {
  test("EAS project ids, bundle ids and packages match app.json; tv-mobile's ascAppId matches eas.json", () => {
    const root = join(import.meta.dir, "..", "..", "..", "apps");
    for (const app of STORE_APPS) {
      const expo = JSON.parse(readFileSync(join(root, app.id, "app.json"), "utf8")).expo;
      expect(expo.extra.eas.projectId).toBe(app.easProjectId);
      expect(expo.ios.bundleIdentifier).toBe(app.bundleId);
      expect(expo.android.package).toBe(app.playPackage);
    }
    const eas = JSON.parse(readFileSync(join(root, "tv-mobile", "eas.json"), "utf8"));
    expect(eas.submit.production.ios.ascAppId).toBe(STORE_APPS[1].ascAppId);
  });
});

describe("version rows: shared counters", () => {
  test("Apple TV isn't flagged when the counter's newest number went to iPad", () => {
    const tf = (platform: "TV_OS" | "IOS", n: string) => ({
      appId: "tv-native" as const, platform, version: "0.17.13", buildNumber: n, uploadedAt: null, processingState: "VALID", internalState: null, externalState: null, expired: false, runId: null,
    });
    const status: StoreStatus = {
      testflight: { ok: true, error: null, items: [tf("TV_OS", "45"), tf("IOS", "46")] },
      play: { ok: true, error: null, items: [] },
      eas: { ok: true, error: null, items: [] },
      easVersions: { ok: true, error: null, items: [{ appId: "tv-native", platform: "IOS", applicationIdentifier: "com.airwave.tv", storeVersion: "0.17.13", buildVersion: "46" }] },
      appVersions: {},
      fetchedAt: "",
    };
    const rows = versionRows(status);
    expect(rows.find((r) => r.key === "tv-native-TV_OS")).toMatchObject({ store: 45, counterStore: 46 });
    expect(rows.filter((r) => r.appId === "tv-native" && r.icon !== "android").some(hasGap)).toBe(false);
  });
});

describe("version rows: empty stores", () => {
  test("a store that answered with no builds counts as having none, an unavailable one doesn't warn", () => {
    const base: StoreStatus = {
      testflight: { ok: true, error: null, items: [] },
      play: { ok: false, error: "not-configured", items: [] },
      eas: { ok: true, error: null, items: [] },
      easVersions: { ok: true, error: null, items: [
        { appId: "tv-mobile", platform: "IOS", applicationIdentifier: "com.airwave.mobile", storeVersion: "1", buildVersion: "1" },
        { appId: "tv-mobile", platform: "ANDROID", applicationIdentifier: "com.airwave.mobile", storeVersion: "1", buildVersion: "1" },
      ] },
      appVersions: {},
      fetchedAt: "",
    };
    const rows = versionRows(base);
    expect(hasGap(rows.find((r) => r.key === "tv-mobile-IOS")!)).toBe(true);
    expect(hasGap(rows.find((r) => r.key === "tv-mobile-android")!)).toBe(false);
  });
});

describe("store status: credential changes", () => {
  test("a load that started before invalidate() doesn't repopulate the cache", async () => {
    const held: (() => void)[] = [];
    let calls = 0;
    const fetchImpl = async (u: string) => {
      if (u.includes("/contents/apps/")) {
        const n = ++calls;
        if (n <= 2) await new Promise<void>((r) => held.push(r));
        return Response.json({ content: Buffer.from(JSON.stringify({ expo: { version: n <= 2 ? "old" : "new" } })).toString("base64") });
      }
      return Response.json({}, { status: 404 });
    };
    const gh = new GitHub(memorySecretStore({ "github-token": "github_pat_x_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), fetchImpl);
    const stores = new StoresService(memorySecretStore(), gh, new Cache(":memory:"), fetchImpl);
    const old = stores.status();
    while (held.length < 2) await Bun.sleep(1);
    stores.invalidate();
    const fresh = await stores.status();
    expect(fresh.appVersions["tv-native"]).toBe("new");
    for (const r of held) r();
    expect((await old).appVersions["tv-native"]).toBe("old");
    // The old load finished last but didn't replace the cached fresh result.
    expect(await stores.status()).toBe(fresh);
  });
});

describe("store status: malformed credentials", () => {
  test("a malformed env credential fails only its own source", async () => {
    const appJson = Buffer.from(JSON.stringify({ expo: { version: "1.0.0" } })).toString("base64");
    const fetchImpl = async (u: string) => (u.includes("/contents/apps/") ? Response.json({ content: appJson }) : Response.json({}, { status: 404 }));
    const gh = new GitHub(memorySecretStore({ "github-token": "github_pat_x_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), fetchImpl);
    const stores = new StoresService(memorySecretStore({ "asc-key": "{not json" }), gh, new Cache(":memory:"), fetchImpl);
    const s = await stores.status();
    expect(s.testflight.ok).toBe(false);
    expect(s.testflight.error).toContain("isn't valid JSON");
    expect(s.play.error).toBe("not-configured");
    expect(s.appVersions["tv-native"]).toBe("1.0.0");
  });
});

describe("version rows", () => {
  test("flags EAS numbers the store never received", () => {
    const status: StoreStatus = {
      testflight: { ok: true, error: null, items: [{ appId: "tv-native", platform: "TV_OS", version: "0.17.13", buildNumber: "44", uploadedAt: null, processingState: "VALID", internalState: null, externalState: null, expired: false, runId: null }] },
      play: { ok: true, error: null, items: [] },
      eas: { ok: true, error: null, items: [] },
      easVersions: { ok: true, error: null, items: [{ appId: "tv-native", platform: "IOS", applicationIdentifier: "com.airwave.tv", storeVersion: "0.17.13", buildVersion: "46" }] },
      appVersions: { "tv-native": "0.17.13" },
      fetchedAt: "",
    };
    const tv = versionRows(status).find((r) => r.key === "tv-native-TV_OS")!;
    expect(tv).toMatchObject({ eas: 46, store: 44, storeWhere: "TestFlight" });
    expect(hasGap(tv)).toBe(true);
  });
});

describe("Google Play quota", () => {
  async function setup() {
    const { pem } = await pkcs8Pem("RS256");
    const state = { playCalls: 0, quota: false };
    const fetchImpl = async (u: string) => {
      if (u.includes("oauth2.googleapis.com")) return Response.json({ access_token: "t", expires_in: 3600 });
      if (u.includes("androidpublisher")) {
        state.playCalls++;
        if (state.quota) return Response.json({ error: { message: "Listing releases quota exceeded." } }, { status: 403 });
        return u.endsWith("/tracks/internal/releases")
          ? Response.json({ releases: [{ releaseName: "1.0", activeArtifacts: [{ versionCode: 4 }], releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_DRAFT" }] })
          : new Response("");
      }
      return Response.json({}, { status: 404 });
    };
    const secrets = memorySecretStore({ "play-service-account": JSON.stringify({ clientEmail: "sa@x.iam", privateKey: pem, tokenUri: "x" }) });
    const gh = new GitHub(secrets, fetchImpl);
    const stores = new StoresService(secrets, gh, new Cache(":memory:"), fetchImpl);
    return { state, stores, settings: new SettingsService(secrets, gh, stores) };
  }

  test("Play is read at most every 20 minutes, even on a forced refresh", async () => {
    const { state, stores } = await setup();
    await stores.status();
    const first = state.playCalls;
    expect(first).toBe(8);
    await stores.status(true);
    await stores.status(true);
    expect(state.playCalls).toBe(first);
    setSystemTime(new Date(Date.now() + 21 * 60_000));
    try {
      await stores.status(true);
      expect(state.playCalls).toBe(first * 2);
    } finally {
      setSystemTime();
    }
  });

  test("a quota 403 keeps the last good releases with a note", async () => {
    const { state, stores } = await setup();
    await stores.status();
    state.quota = true;
    setSystemTime(new Date(Date.now() + 21 * 60_000));
    try {
      const play = (await stores.status(true)).play;
      expect(play.ok).toBe(true);
      expect(play.items.map((r) => r.versionCodes)).toEqual([[4], [4]]);
      expect(play.note).toContain("quota exceeded");
      // The failed attempt also waits out the interval before trying again.
      const calls = state.playCalls;
      await stores.status(true);
      expect(state.playCalls).toBe(calls);
    } finally {
      setSystemTime();
    }
  });

  test("the Settings check never calls Play: unchecked before a read, then the read's result", async () => {
    const { state, stores, settings } = await setup();
    const before = (await settings.status()).credentials.find((c) => c.id === "play-service-account")!;
    expect(before.ok).toBeNull();
    expect(state.playCalls).toBe(0);
    await stores.status();
    const calls = state.playCalls;
    const after = (await settings.status()).credentials.find((c) => c.id === "play-service-account")!;
    expect(after.ok).toBe(true);
    expect(state.playCalls).toBe(calls);
  });

  test("each credential keeps its own throttle and last-good read", async () => {
    const { state, stores } = await setup();
    const { pem } = await pkcs8Pem("RS256");
    const a = JSON.stringify({ clientEmail: "a@x.iam", privateKey: pem, tokenUri: "x" });
    const b = JSON.stringify({ clientEmail: "b@x.iam", privateKey: pem, tokenUri: "x" });
    await stores.playSnapshot(a);
    await stores.playSnapshot(b);
    const calls = state.playCalls;
    await stores.playSnapshot(a);
    await stores.playSnapshot(b);
    expect(state.playCalls).toBe(calls);
    expect(stores.peekPlay(a)?.items?.length).toBe(2);
  });

  test("Versions judges no Android gap from an older read", async () => {
    const { state, stores } = await setup();
    await stores.status();
    state.quota = true;
    setSystemTime(new Date(Date.now() + 21 * 60_000));
    try {
      const s = await stores.status(true);
      s.easVersions = { ok: true, error: null, items: [{ appId: "tv-mobile", platform: "ANDROID", applicationIdentifier: "com.airwave.mobile", storeVersion: "1", buildVersion: "9" }] };
      const row = versionRows(s).find((r) => r.key === "tv-mobile-android")!;
      expect(row.store).toBe(4);
      expect(hasGap(row)).toBe(false);
    } finally {
      setSystemTime();
    }
  });
});

describe("rejected runs", () => {
  test("a failed run whose approval was rejected is marked rejected", async () => {
    const run = (id: number, conclusion: string) => ({
      id, path: ".github/workflows/store-builds.yml", display_title: "store-builds: fire_tv @ abcdef1 (submit: no)", status: "completed", conclusion,
      head_branch: "main", head_sha: "abcdef1", head_commit: null, actor: null, created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      run_started_at: null, html_url: "x", run_attempt: 1,
    });
    const fetchImpl = async (u: string) => {
      if (u.includes("store-builds.yml/runs")) return Response.json({ workflow_runs: [run(1, "failure"), run(2, "failure"), run(3, "success")] });
      if (u.includes("submit-store-build.yml/runs")) return Response.json({ workflow_runs: [] });
      if (u.endsWith("/runs/1/approvals")) return Response.json([{ state: "rejected", comment: "", user: { login: "q" }, environments: [{ name: "store-release" }] }]);
      if (u.endsWith("/approvals")) return Response.json([]);
      return Response.json({}, { status: 404 });
    };
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": "github_pat_x_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), fetchImpl));
    const list = await runs.list();
    expect(list.map((r) => [r.id, r.rejected, displayState(r)])).toEqual([
      [1, true, "rejected"],
      [2, false, "failed"],
      [3, false, "succeeded"],
    ]);
  });
});

describe("run list latency", () => {
  test("a slow approvals look-up can't hold back the run list", async () => {
    const run = (id: number, status: string, conclusion: string | null) => ({
      id, path: ".github/workflows/store-builds.yml", display_title: "store-builds: ipad @ abcdef1 (submit: no)", status, conclusion,
      head_branch: "main", head_sha: "abcdef1", head_commit: null, actor: null, created_at: `2026-12-21T00:00:0${id}Z`, updated_at: "2026-12-21T00:00:00Z",
      run_started_at: null, html_url: "x", run_attempt: 1,
    });
    const fetchImpl = async (u: string) => {
      if (u.includes("store-builds.yml/runs")) return Response.json({ workflow_runs: [run(1, "completed", "failure"), run(2, "waiting", null)] });
      if (u.includes("submit-store-build.yml/runs")) return Response.json({ workflow_runs: [] });
      if (u.endsWith("/approvals")) return new Promise<Response>(() => undefined);
      return Response.json({}, { status: 404 });
    };
    const runs = new RunsService(new GitHub(memorySecretStore({ "github-token": "github_pat_x_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), fetchImpl));
    const started = Date.now();
    const list = await runs.list();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(list.find((r) => r.id === 2)?.status).toBe("waiting");
    expect(list.find((r) => r.id === 1)?.rejected).toBe(false);
  });
});
