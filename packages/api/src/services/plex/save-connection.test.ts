import { describe, expect, test } from "bun:test";

import { reconnectProblem, reconnectUpdate } from "./save-connection";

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
