import { describe, expect, test } from "bun:test";

import { isHttpsDowngrade, lanHostWarning } from "./lan-host";

describe("isHttpsDowngrade", () => {
  test("only HTTPS → HTTP counts", () => {
    expect(isHttpsDowngrade("https://a:32400", "http://b:32400")).toBe(true);
    expect(isHttpsDowngrade("HTTPS://a:32400", " HTTP://b:32400")).toBe(true);
    expect(isHttpsDowngrade("https://a:32400", "https://b:32400")).toBe(false);
    expect(isHttpsDowngrade("http://a:32400", "http://b:32400")).toBe(false);
    expect(isHttpsDowngrade(null, "http://b:32400")).toBe(false);
  });
});

describe("lanHostWarning", () => {
  test("LAN IPs and real hostnames pass", () => {
    for (const h of ["192.168.1.10", "10.0.0.5", "172.32.0.1", "172.15.9.9", "nas.local", "plex.example.com", "192-168-1-10.abc123.plex.direct", ""]) {
      expect(lanHostWarning(h)).toBeNull();
    }
  });

  test("Docker bridge range warns", () => {
    for (const h of ["172.16.0.2", "172.17.0.1", "172.31.255.254", " 172.18.0.3 "]) {
      expect(lanHostWarning(h)).toContain("Docker network");
    }
  });

  test("loopback warns", () => {
    for (const h of ["localhost", "127.0.0.1", "::1", "[::1]", "0:0:0:0:0:0:0:1", "[0000::0001]"]) {
      expect(lanHostWarning(h)).toContain("loopback");
    }
  });

  test("Docker-internal and bare container names warn", () => {
    expect(lanHostWarning("host.docker.internal")).toContain("Docker-internal");
    expect(lanHostWarning("plex")).toContain("container or service name");
    expect(lanHostWarning("ix-plex-plex-1")).toContain("container or service name");
  });
});
