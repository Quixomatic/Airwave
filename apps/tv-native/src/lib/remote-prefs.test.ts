/// <reference types="bun" />
import { describe, expect, mock, test } from "bun:test";

const disk = new Map<string, string>();
mock.module("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => disk.get(k) ?? null,
    setItem: async (k: string, v: string) => void disk.set(k, v),
  },
}));

const prefs = await import("./remote-prefs");

describe("remote prefs", () => {
  test("swipes are off by default, and bad stored values fall back per field", () => {
    expect(prefs.parseRemotePrefs(null)).toEqual({ swipes: false, sensitivity: "medium", momentum: true });
    expect(prefs.parseRemotePrefs("not json")).toEqual(prefs.DEFAULT_REMOTE_PREFS);
    expect(prefs.parseRemotePrefs(JSON.stringify({ swipes: true, sensitivity: "max", momentum: "yes" }))).toEqual({ swipes: true, sensitivity: "medium", momentum: true });
  });

  test("a change persists, notifies, and survives a reload", async () => {
    let calls = 0;
    const off = prefs.subscribeRemotePrefs(() => calls++);
    prefs.setRemotePrefs({ swipes: true, sensitivity: "high" });
    prefs.setRemotePrefs({ swipes: true });
    off();
    expect(calls).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(disk.get("cg-remote-prefs")!)).toEqual({ swipes: true, sensitivity: "high", momentum: true });
    await prefs.hydrateRemotePrefs();
    expect(prefs.getRemotePrefs()).toEqual({ swipes: true, sensitivity: "high", momentum: true });
  });
});
