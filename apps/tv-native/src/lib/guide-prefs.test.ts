/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from "bun:test";

// AsyncStorage is native: stand in for it with a map, so the store's hydrate / persist round trip runs for real.
const disk = new Map<string, string>();
/** true: every read fails; a key: only reads of that key fail. */
let failReads: boolean | string = false;
let failWrites = false;
mock.module("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => {
      if (failReads === true || failReads === k) throw new Error("storage unavailable");
      return disk.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => {
      if (failWrites) throw new Error("storage full");
      disk.set(k, v);
    },
    removeItem: async (k: string) => void disk.delete(k),
  },
}));

const prefs = await import("./guide-prefs");

const KEY = "cg-guide-prefs";
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  disk.clear();
  failReads = false;
  failWrites = false;
  prefs.resetNativeGuideCrash();
  await prefs.hydrateGuidePrefs(); // back to the defaults
});

describe("parseGuidePrefs", () => {
  test("the default is the native rows (Classic is a choice in Settings)", () => {
    expect(prefs.DEFAULT_GUIDE_PREFS).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs(null)).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs(undefined)).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs("")).toEqual({ rows: "native" });
  });

  test("reads a stored value", () => {
    expect(prefs.parseGuidePrefs('{"rows":"classic"}')).toEqual({ rows: "classic" });
    expect(prefs.parseGuidePrefs('{"rows":"native"}')).toEqual({ rows: "native" });
  });

  test("an unknown or invalid value falls back to the default", () => {
    expect(prefs.parseGuidePrefs('{"rows":"turbo"}')).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs('{"rows":42}')).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs('{"rows":null}')).toEqual({ rows: "native" });
    expect(prefs.parseGuidePrefs('{"other":"x"}')).toEqual({ rows: "native" });
  });

  test("anything that is not a JSON object falls back to the defaults", () => {
    for (const raw of ["not json", "[]", '"native"', "7", "null", "{"]) expect(prefs.parseGuidePrefs(raw)).toEqual({ rows: "native" });
  });

  test("ignores fields it does not know", () => {
    expect(prefs.parseGuidePrefs('{"rows":"classic","theme":"dark"}')).toEqual({ rows: "classic" });
  });
});

describe("the pref store", () => {
  test("hydrates what an earlier run stored", async () => {
    disk.set(KEY, '{"rows":"native"}');
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
  });

  test("a saved Classic choice stays Classic now that Native is the default", async () => {
    disk.set(KEY, '{"rows":"classic"}');
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs()).toEqual({ rows: "classic" });
    await prefs.hydrateGuidePrefs(); // and on every later launch
    expect(prefs.getGuidePrefs()).toEqual({ rows: "classic" });
  });

  test("nothing saved means the default, Native", async () => {
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
  });

  test("hydrating invalid storage leaves the defaults", async () => {
    disk.set(KEY, '{"rows":"nope"}');
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
  });

  test("a storage failure never blocks launch and leaves the defaults", async () => {
    failReads = true;
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
  });

  test("a change persists and survives a relaunch", async () => {
    prefs.setGuidePrefs({ rows: "classic" });
    await flush();
    expect(JSON.parse(disk.get(KEY)!)).toEqual({ rows: "classic" });
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs().rows).toBe("classic");
  });

  test("a change notifies subscribers; setting the same value does not", () => {
    let calls = 0;
    const off = prefs.subscribeGuidePrefs(() => calls++);
    const before = prefs.getGuidePrefs();
    prefs.setGuidePrefs({ rows: "classic" });
    expect(calls).toBe(1);
    const after = prefs.getGuidePrefs();
    expect(after).not.toBe(before);
    prefs.setGuidePrefs({ rows: "classic" });
    expect(calls).toBe(1);
    expect(prefs.getGuidePrefs()).toBe(after); // the snapshot React reads keeps its identity until a pref changes
    prefs.setGuidePrefs({ rows: "native" });
    expect(calls).toBe(2);
    off();
    prefs.setGuidePrefs({ rows: "classic" });
    expect(calls).toBe(2);
  });

  test("an invalid value is ignored", () => {
    prefs.setGuidePrefs({ rows: "turbo" as never });
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
    prefs.setGuidePrefs({ rows: undefined });
    expect(prefs.getGuidePrefs()).toEqual({ rows: "native" });
  });
});

describe("the crash sentinel", () => {
  const IN_FLIGHT = "cg-guide-native-inflight";

  test("a clean launch has no crash, and until the marker is read a crash is assumed", async () => {
    prefs.resetNativeGuideCrash();
    expect(prefs.nativeGuideCrashed()).toBe(true);
    let calls = 0;
    const off = prefs.subscribeGuidePrefs(() => calls++);
    await prefs.hydrateGuidePrefs();
    expect(prefs.nativeGuideCrashed()).toBe(false);
    expect(calls).toBe(1); // a guide already on screen hears the answer
    off();
  });

  test("a flag that cannot be stored reports it, so the native rows do not draw", async () => {
    failWrites = true;
    const s = prefs.armNativeGuide();
    expect(await s.ready).toBe(false);
    s.release();
  });

  test("the flag is stored before the native rows draw, and removed on release", async () => {
    const s = prefs.armNativeGuide();
    expect(await s.ready).toBe(true);
    expect(disk.get(IN_FLIGHT)).toBe("1");
    s.release();
    await flush();
    expect(disk.has(IN_FLIGHT)).toBe(false);
  });

  test("a flag left behind means the app died while the native rows were drawing, on this and every later launch", async () => {
    await prefs.armNativeGuide().ready; // never released: the process died
    await prefs.hydrateGuidePrefs();
    expect(prefs.nativeGuideCrashed()).toBe(true);
    await prefs.hydrateGuidePrefs();
    expect(prefs.nativeGuideCrashed()).toBe(true);
  });

  test("the flag stays while any native rows are still in their first seconds", async () => {
    const a = prefs.armNativeGuide();
    const b = prefs.armNativeGuide();
    await Promise.all([a.ready, b.ready]);
    a.release();
    a.release(); // a second release of the same rows changes nothing
    await flush();
    expect(disk.get(IN_FLIGHT)).toBe("1");
    b.release();
    await flush();
    expect(disk.has(IN_FLIGHT)).toBe(false);
  });

  test("picking Native again forgets the crash and notifies", async () => {
    await prefs.armNativeGuide().ready;
    await prefs.hydrateGuidePrefs();
    let calls = 0;
    const off = prefs.subscribeGuidePrefs(() => calls++);
    prefs.clearNativeGuideCrash();
    await flush();
    expect(prefs.nativeGuideCrashed()).toBe(false);
    expect(disk.has(IN_FLIGHT)).toBe(false);
    expect(calls).toBe(1);
    prefs.clearNativeGuideCrash();
    expect(calls).toBe(1);
    off();
  });

  test("a marker that cannot be read counts as a crash, even when the Native pref reads fine", async () => {
    disk.set(KEY, '{"rows":"native"}');
    disk.set(IN_FLIGHT, "1");
    failReads = IN_FLIGHT;
    await prefs.hydrateGuidePrefs();
    expect(prefs.getGuidePrefs().rows).toBe("native");
    expect(prefs.nativeGuideCrashed()).toBe(true);
  });
});
