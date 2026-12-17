import { beforeEach, describe, expect, mock, test } from "bun:test";

const server: { prefs: unknown; fail: boolean; posts: unknown[] } = { prefs: null, fail: false, posts: [] };
mock.module("./api", () => ({
  api: {
    playbackPrefs: async () => {
      if (server.fail) throw new Error("offline");
      return { prefs: server.prefs, updatedAt: server.prefs ? "2026-12-17T00:00:00.000Z" : null };
    },
    setPlaybackPrefs: async (prefs: unknown) => {
      if (server.fail) throw new Error("offline");
      server.posts.push(prefs);
      server.prefs = prefs;
      return { prefs, updatedAt: "2026-12-17T00:00:01.000Z" };
    },
  },
}));

const store = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
} as Storage;

const prefs = await import("./playback-prefs");
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("playback prefs sync", () => {
  beforeEach(() => {
    server.prefs = null;
    server.fail = false;
    server.posts = [];
  });

  test("defaults to subtitles off and sends the device language when no languages are chosen", () => {
    expect(prefs.getPlaybackPrefs().subtitleMode).toBe("off");
    expect(prefs.playbackPrefsQuery().subLangs).toEqual([prefs.deviceLanguage()]);
  });

  test("adopts the server's copy when this device has no unsaved change", async () => {
    server.prefs = { subtitleMode: "on", subtitleLangs: ["fr"], preferSdh: true, audioLangs: [] };
    await prefs.syncPlaybackPrefs();
    expect(prefs.getPlaybackPrefs()).toEqual({ subtitleMode: "on", subtitleLangs: ["fr"], preferSdh: true, audioLangs: [] });
    expect(prefs.playbackPrefsQuery()).toMatchObject({ subMode: "on", subLangs: ["fr"], subSdh: true });
  });

  test("an edit made offline is kept, wins over the server's copy, and is pushed at the next sync", async () => {
    server.fail = true;
    prefs.setPlaybackPrefs({ subtitleMode: "auto", subtitleLangs: ["en", "es"] });
    await flush();
    expect(JSON.parse(store.get("airwave.playbackPrefs")!).dirty).toBe(true);

    server.fail = false;
    server.prefs = { subtitleMode: "off", subtitleLangs: [], preferSdh: false, audioLangs: [] };
    await prefs.syncPlaybackPrefs();
    expect(server.posts).toHaveLength(1);
    expect(server.prefs).toMatchObject({ subtitleMode: "auto", subtitleLangs: ["en", "es"] });
    expect(JSON.parse(store.get("airwave.playbackPrefs")!).dirty).toBe(false);
  });

  test("toggling a language appends it, and toggling it again removes it", () => {
    expect(prefs.toggleLanguage(["en"], "fr")).toEqual(["en", "fr"]);
    expect(prefs.toggleLanguage(["en", "fr"], "en")).toEqual(["fr"]);
  });
});
