import { describe, expect, test } from "bun:test";

import { MAX_DIAGNOSTICS_BYTES, sanitizeDiagnostics } from "./diagnostics";
import type { PrismaClient } from "@airwave/db";

import { buildPlaybackLogReport, type ReportLog, formatPlaybackReport } from "./report";

const at = (iso: string) => new Date(iso);

const row = (over: Partial<ReportLog> = {}): ReportLog => ({
  outcome: "playing",
  error: null,
  createdAt: at("2026-12-13T01:00:00.000Z"),
  channelName: "Sitcoms",
  title: "Show — Pilot",
  ratingKey: "123",
  mode: "direct",
  connection: "local",
  sourceContainer: "mkv",
  sourceVideoCodec: "hevc",
  sourceAudioCodec: "eac3",
  decision: null,
  decodedWidth: 1920,
  decodedHeight: 1080,
  diagnostics: null,
  ...over,
});

describe("sanitizeDiagnostics", () => {
  test("keeps a plain object", () => {
    expect(sanitizeDiagnostics({ a: 1, events: ["load"] })).toEqual({ a: 1, events: ["load"] });
  });

  test("drops non-objects", () => {
    expect(sanitizeDiagnostics(undefined)).toBeUndefined();
    expect(sanitizeDiagnostics(null)).toBeUndefined();
    expect(sanitizeDiagnostics("text")).toBeUndefined();
    expect(sanitizeDiagnostics([1, 2])).toBeUndefined();
  });

  test("replaces an oversized blob with a marker", () => {
    const big = { blob: "x".repeat(MAX_DIAGNOSTICS_BYTES) };
    expect(sanitizeDiagnostics(big)).toEqual({ truncated: true, bytes: JSON.stringify(big).length });
  });

  test("strips NUL characters Postgres JSONB can't store, from keys and strings", () => {
    const out = sanitizeDiagnostics({ "k\u0000ey": "a\u0000b", nested: { list: ["x\u0000"] }, literal: "\\u0000" });
    expect(out).toEqual({ key: "ab", nested: { list: ["x"] }, literal: "\\u0000" });
  });

  test("a key that becomes __proto__ after NUL stripping stays a plain property", () => {
    const out = sanitizeDiagnostics(JSON.parse('{"__pro\\u0000to__": {"x": 1}}')) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(["__proto__"]);
    expect(JSON.stringify(out)).toBe('{"__proto__":{"x":1}}');
  });

  test("measures the limit in UTF-8 bytes, not string length", () => {
    const multibyte = { blob: "界".repeat(6000) }; // ~6k UTF-16 units, ~18k UTF-8 bytes
    const json = JSON.stringify(multibyte);
    expect(json.length).toBeLessThan(MAX_DIAGNOSTICS_BYTES);
    expect(sanitizeDiagnostics(multibyte)).toEqual({ truncated: true, bytes: Buffer.byteLength(json, "utf8") });
  });
});

describe("formatPlaybackReport", () => {
  const problem = row({
    outcome: "stalled",
    error: "frozen: no progress for 12s (pos=1310.2s buffering=false)",
    createdAt: at("2026-12-13T01:30:00.000Z"),
    decision: { videoDecision: "copy", audioDecision: "transcode", audioCodec: "aac" },
  });

  test("works with what older clients send (no device, no diagnostics)", () => {
    const md = formatPlaybackReport({ serverVersion: "0.16.10", log: problem, deviceId: null, device: null, recent: [problem] });
    expect(md).toContain("- **Airwave server:** 0.16.10");
    expect(md).toContain("- **Outcome:** stalled");
    expect(md).toContain("frozen: no progress for 12s");
    expect(md).toContain("- Delivery: direct · local");
    expect(md).toContain("- Source: mkv / hevc / eac3");
    expect(md).toContain("- Plex decision: video copy, audio transcode (aac)");
    expect(md).toContain("- Unknown device");
    expect(md).toContain("_None: this app version doesn't send extended diagnostics._");
  });

  test("includes device details and the client's diagnostics when present", () => {
    const md = formatPlaybackReport({
      serverVersion: null,
      log: { ...problem, diagnostics: { appVersion: "0.17.0", remainingS: 4 } },
      deviceId: "abcdef0123456789",
      device: {
        deviceId: "abcdef0123456789",
        platform: "ios",
        model: "iOS device",
        osVersion: "26.1",
        userAgent: "expo/ios 26.1",
        screenWidth: 3840,
        screenHeight: 2160,
        hdr: true,
      },
      recent: [problem],
    });
    expect(md).toContain("- **Airwave server:** —");
    expect(md).toContain("- Platform: ios · OS 26.1 · iOS device");
    expect(md).toContain("- Screen: 3840×2160 · HDR");
    expect(md).toContain("- Device id: abcdef01…");
    expect(md).toContain('"appVersion": "0.17.0"');
  });

  test("non-scalar decision fields are ignored instead of throwing", () => {
    const md = formatPlaybackReport({
      log: { ...problem, decision: { videoDecision: { toString: 1 }, audioDecision: "copy", container: ["mkv"] } },
      deviceId: null,
      device: null,
      recent: [],
    });
    expect(md).toContain("- Plex decision: audio copy");
  });

  test("no device id → no activity table (unidentified devices aren't merged)", () => {
    const md = formatPlaybackReport({ log: problem, deviceId: null, device: null, recent: [] });
    expect(md).not.toContain("Recent activity");
  });

  test("activity table shows offsets from the problem and escapes cells", () => {
    const earlier = row({ title: "A | B", createdAt: at("2026-12-13T01:07:57.000Z") });
    const md = formatPlaybackReport({ log: problem, deviceId: null, device: null, recent: [earlier, problem] });
    expect(md).toContain("| -22m 03s | playing | A \\| B | direct · local |  |");
    expect(md).toContain("| 0s | **stalled** |");
  });
});

describe("buildPlaybackLogReport", () => {
  /** A fake Prisma with one stored row, its channel, and no registered device. */
  const fake = (over: Record<string, unknown> = {}) => {
    const stored = { ...row({ outcome: "stalled", channelName: null }), id: "log1", channelId: "ch1", deviceId: null, ...over };
    const channelLookups: string[] = [];
    const prisma = {
      playbackLog: { findUnique: async () => stored, findMany: async () => [] },
      tvDevice: { findUnique: async () => null },
      channel: {
        findUnique: async ({ where }: { where: { id: string } }) => {
          channelLookups.push(where.id);
          return where.id === "ch1" ? { name: "Sitcoms", number: 12 } : null;
        },
      },
    } as unknown as PrismaClient;
    return { prisma, channelLookups };
  };

  test("resolves the channel name from channelId when the client didn't send one", async () => {
    const { prisma } = fake();
    const { markdown } = await buildPlaybackLogReport(prisma, "log1");
    expect(markdown).toContain("- Channel: Sitcoms (ch 12)");
  });

  test("keeps a client-sent channel name without a lookup", async () => {
    const { prisma, channelLookups } = fake({ channelName: "Cartoons" });
    const { markdown } = await buildPlaybackLogReport(prisma, "log1");
    expect(markdown).toContain("- Channel: Cartoons");
    expect(channelLookups).toEqual([]);
  });

  test("a deleted channel still renders the dash", async () => {
    const { prisma } = fake({ channelId: "gone" });
    const { markdown } = await buildPlaybackLogReport(prisma, "log1");
    expect(markdown).toContain("- Channel: —");
  });
});
