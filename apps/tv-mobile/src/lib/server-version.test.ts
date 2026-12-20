// Copied from apps/tv-native/src/lib/server-version.test.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { fetchServerVersion, parseIdentityVersion, serverVersionLine, serverVersionValue } from "./server-version";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("parseIdentityVersion", () => {
  test("reads the version from an Airwave identity", () => {
    expect(parseIdentityVersion({ product: "airwave", version: "0.16.21", instanceId: "x", name: "Den" })).toBe("0.16.21");
  });
  test("rejects bodies that aren't an Airwave identity", () => {
    expect(parseIdentityVersion(null)).toBeNull();
    expect(parseIdentityVersion("<html>")).toBeNull();
    expect(parseIdentityVersion({ ok: true })).toBeNull();
    expect(parseIdentityVersion({ product: "plex", version: "1.40.0" })).toBeNull();
    expect(parseIdentityVersion({ product: "airwave", version: 16 })).toBeNull();
    expect(parseIdentityVersion({ product: "airwave", version: "  " })).toBeNull();
  });
});

describe("fetchServerVersion", () => {
  test("asks the server's /api/identity", async () => {
    let asked = "";
    const v = await fetchServerVersion("http://tv.local:3000", async (url) => {
      asked = url;
      return json({ product: "airwave", version: "0.16.21" });
    });
    expect(asked).toBe("http://tv.local:3000/api/identity");
    expect(v).toEqual({ status: "known", version: "0.16.21" });
  });
  test("no server configured → disconnected, without a request", async () => {
    let called = false;
    const v = await fetchServerVersion("", async () => {
      called = true;
      return json({});
    });
    expect(v).toEqual({ status: "disconnected" });
    expect(called).toBe(false);
  });
  test("unreachable or timed out → disconnected", async () => {
    expect(await fetchServerVersion("http://x", () => Promise.reject(new Error("offline")))).toEqual({ status: "disconnected" });
    expect(await fetchServerVersion("http://x", () => new Promise<Response>(() => {}), 10)).toEqual({ status: "disconnected" });
  });
  test("a body that drops or stalls → disconnected, and the stalled request is aborted", async () => {
    const dropped = new Response(new ReadableStream({ start: (c) => c.error(new TypeError("connection reset")) }), { status: 200 });
    expect(await fetchServerVersion("http://x", async () => dropped)).toEqual({ status: "disconnected" });
    let signal: AbortSignal | undefined;
    const stalled = await fetchServerVersion(
      "http://x",
      async (_url, init) => {
        signal = init.signal;
        return new Response(new ReadableStream({ start: () => {} }), { status: 200 });
      },
      10,
    );
    expect(stalled).toEqual({ status: "disconnected" });
    expect(signal?.aborted).toBe(true);
  });
  test("an older server without /api/identity → unknown", async () => {
    expect(await fetchServerVersion("http://x", async () => json({ error: "Not found" }, 404))).toEqual({ status: "unknown" });
    // The single-container build's SPA fallback answers unknown paths with index.html.
    expect(await fetchServerVersion("http://x", async () => new Response("<!doctype html>", { status: 200 }))).toEqual({
      status: "unknown",
    });
  });
});

describe("labels", () => {
  test("Server page value", () => {
    expect(serverVersionValue(undefined)).toBe("Checking…");
    expect(serverVersionValue({ status: "known", version: "0.16.21" })).toBe("0.16.21");
    expect(serverVersionValue({ status: "unknown" })).toBe("Unknown");
    expect(serverVersionValue({ status: "disconnected" })).toBe("Not connected");
  });
  test("About page line shows only once connected", () => {
    expect(serverVersionLine(undefined)).toBeNull();
    expect(serverVersionLine({ status: "disconnected" })).toBeNull();
    expect(serverVersionLine({ status: "known", version: "0.16.21" })).toBe("Server version 0.16.21");
    expect(serverVersionLine({ status: "unknown" })).toBe("Server version unknown");
  });
});
