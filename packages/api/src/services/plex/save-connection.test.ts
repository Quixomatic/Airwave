import { describe, expect, test } from "bun:test";

import { reconnectUpdate } from "./save-connection";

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
  test("never writes the label", () => {
    expect("name" in reconnectUpdate(data, undefined)).toBe(false);
    expect("name" in reconnectUpdate(data, "https://new.example.com")).toBe(false);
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
