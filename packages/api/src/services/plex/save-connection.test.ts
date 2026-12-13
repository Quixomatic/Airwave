import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { describeConnectError, reconnectProblem, reconnectUpdate, saveConnection, verifyPlexEndpoint } from "./save-connection";

const data = {
  type: "PLEX" as const,
  name: "Plex Server",
  baseUrl: "http://192.168.1.50:32400",
  remoteUrl: null,
  relayUrl: null,
  machineIdentifier: "abc",
  token: "enc",
  clientIdentifier: "cid",
  webAppUrl: "https://new.example.com",
  ownerUserId: "u1",
  enabled: true,
  isDefault: true,
};

describe("reconnectUpdate", () => {
  test("never writes the label, owner, or enabled/default flags", () => {
    for (const out of [reconnectUpdate(data, undefined), reconnectUpdate(data, "https://new.example.com")]) {
      for (const key of ["name", "ownerUserId", "enabled", "isDefault"]) expect(key in out).toBe(false);
    }
  });

  test("keeps the stored Web App URL when none was entered", () => {
    expect("webAppUrl" in reconnectUpdate({ ...data, webAppUrl: null }, undefined)).toBe(false);
  });

  test("writes an entered Web App URL", () => {
    expect(reconnectUpdate(data, "https://new.example.com")).toMatchObject({ webAppUrl: "https://new.example.com" });
  });

  test("updates the connection", () => {
    expect(reconnectUpdate(data, undefined)).toMatchObject({ baseUrl: "http://192.168.1.50:32400", token: "enc" });
  });
});

describe("reconnectProblem", () => {
  const https = { id: "s1", machineIdentifier: "abc", baseUrl: "https://plex.example.com:32400" };
  const http = { ...https, baseUrl: "http://172.17.0.2:32400" };

  test("refuses a different server when editing a specific source", () => {
    expect(reconnectProblem(http, { sourceId: "s1", machineIdentifier: "other", baseUrl: "http://192.168.1.50:32400" })).toContain("isn't this source's server");
  });

  test("refuses an HTTPS → HTTP downgrade without consent", () => {
    expect(reconnectProblem(https, { sourceId: "s1", machineIdentifier: "abc", baseUrl: "http://192.168.1.50:32400" })).toContain("HTTPS");
    expect(reconnectProblem(https, { machineIdentifier: "abc", baseUrl: "HTTP://192.168.1.50:32400" })).toContain("HTTPS");
  });

  test("allows an explicit downgrade, HTTPS → HTTPS, and HTTP → HTTP", () => {
    expect(reconnectProblem(https, { sourceId: "s1", machineIdentifier: "abc", baseUrl: "http://192.168.1.50:32400", allowInsecure: true })).toBeNull();
    expect(reconnectProblem(https, { sourceId: "s1", machineIdentifier: "abc", baseUrl: "https://192-168-1-50.x.plex.direct:32400" })).toBeNull();
    expect(reconnectProblem(http, { sourceId: "s1", machineIdentifier: "abc", baseUrl: "http://192.168.1.50:32400" })).toBeNull();
  });
});

// Error shapes captured from Bun's fetch against a real Plex on a LAN.
const bunError = (code: string, message: string, name = "TypeError") => Object.assign(new Error(message), { name, code });

describe("describeConnectError", () => {
  const url = "https://192.168.1.168:32400";
  test("TLS altname → use plex.direct or turn SSL off", () => {
    const msg = describeConnectError(bunError("ERR_TLS_CERT_ALTNAME_INVALID", "ERR_TLS_CERT_ALTNAME_INVALID fetching ..."), url);
    expect(msg).toContain("plex.direct");
    expect(msg).toContain("turn SSL off");
  });
  test("DNS failure", () => {
    expect(describeConnectError(bunError("ENOTFOUND", "getaddrinfo ENOTFOUND x.plex.direct"), url)).toContain("Couldn't resolve");
  });
  test("refused", () => {
    expect(describeConnectError(bunError("ECONNREFUSED", "ECONNREFUSED: Unable to connect."), url)).toContain("Nothing answered");
  });
  test("timeout", () => {
    expect(describeConnectError(bunError("23", "The operation timed out.", "TimeoutError"), url)).toContain("didn't respond in time");
  });
  test("anything else keeps the message", () => {
    expect(describeConnectError(new Error("boom"), url)).toContain("boom");
  });
});

describe("verifyPlexEndpoint", () => {
  const ok = (machineIdentifier: string) =>
    (async () => new Response(JSON.stringify({ MediaContainer: { machineIdentifier } }))) as unknown as typeof fetch;

  test("passes when the address is the selected server", async () => {
    await verifyPlexEndpoint("http://192.168.1.168:32400", "abc", ok("abc"));
  });

  test("refuses a different server", async () => {
    await expect(verifyPlexEndpoint("http://192.168.1.168:32400", "abc", ok("other"))).rejects.toThrow("different Plex server");
  });

  test("turns a TLS failure into a clear 400 before anything is saved", async () => {
    const failing = (async () => {
      throw bunError("ERR_TLS_CERT_ALTNAME_INVALID", "ERR_TLS_CERT_ALTNAME_INVALID fetching ...");
    }) as unknown as typeof fetch;
    const err = await verifyPlexEndpoint("https://192.168.1.168:32400", "abc", failing).catch((e) => e);
    expect(err.status).toBe(400);
    expect(err.message).toContain("plex.direct");
  });

  test("refuses a non-Plex or erroring answer", async () => {
    const notPlex = (async () => new Response("<html>")) as unknown as typeof fetch;
    await expect(verifyPlexEndpoint("http://x:32400", "abc", notPlex)).rejects.toThrow("didn't answer like a Plex server");
    const err500 = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(verifyPlexEndpoint("http://x:32400", "abc", err500)).rejects.toThrow("HTTP 500");
  });
});

describe("saveConnection", () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  beforeAll(() => {
    process.env.BETTER_AUTH_SECRET ??= "test-secret-for-token-crypto-abc123";
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    calls.length = 0;
  });
  const stubFetch = () => {
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith("/identity")) return new Response(JSON.stringify({ MediaContainer: { machineIdentifier: "abc" } }));
      return new Response("[]");
    }) as unknown as typeof fetch;
  };
  const input = { clientId: "cid", token: "tok", name: "Plex", machineIdentifier: "abc", baseUrl: "http://192.168.1.50:32400", sourceId: "s1" };

  test("acknowledges its own write even if a later save lands before the read", async () => {
    stubFetch();
    const prisma = {
      mediaSource: {
        findUnique: async () => ({ id: "s1", machineIdentifier: "abc", baseUrl: "http://172.17.0.2:32400" }),
        updateMany: async () => ({ count: 1 }),
        findUniqueOrThrow: async () => ({ id: "s1", name: "Mine", baseUrl: "http://successor:32400", token: "successor-token" }),
      },
    };
    const out = await saveConnection(prisma as never, input, "u1");
    expect(out.baseUrl).toBe("http://192.168.1.50:32400");
    expect(out.token).not.toBe("successor-token");
    expect(out.name).toBe("Mine");
  });

  test("refuses an unconsented downgrade before contacting the entered address", async () => {
    stubFetch();
    const prisma = {
      mediaSource: { findUnique: async () => ({ id: "s1", machineIdentifier: "abc", baseUrl: "https://plex.example.com:32400" }) },
    };
    await expect(saveConnection(prisma as never, input, "u1")).rejects.toThrow("HTTPS");
    expect(calls).toHaveLength(0);
  });

  test("refuses a missing source before contacting the entered address", async () => {
    stubFetch();
    const prisma = { mediaSource: { findUnique: async () => null } };
    await expect(saveConnection(prisma as never, input, "u1")).rejects.toThrow("Source not found");
    expect(calls).toHaveLength(0);
  });
});
