/// <reference types="bun" />
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

// The dispatcher with its real layer stack and swipe stepper. Only the outside world is stood in for: React's hooks (effects run
// at once, cleanups are collected), react-native-tvos's remote event hook and pan control, the keyboard module and storage.
type RawEvent = { eventType: string; eventKeyAction?: number; body?: { state: string; x: number; y: number; velocityX: number; velocityY: number } };
let remote: (e: RawEvent) => void = () => {
  throw new Error("no TV event handler");
};
const cleanups: Array<() => void> = [];
const panCalls: string[] = [];
mock.module("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
}));
mock.module("react-native", () => ({
  Platform: { OS: "ios", isTV: true },
  useTVEventHandler: (cb: typeof remote) => {
    remote = cb;
  },
  TVEventControl: {
    enableTVMenuKey() {},
    disableTVMenuKey() {},
    enableTVPanGesture: () => panCalls.push("on"),
    disableTVPanGesture: () => panCalls.push("off"),
  },
}));
mock.module("@airwave/key-input", () => ({ addHardwareKeyListener: () => ({ remove() {} }) }));
mock.module("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

const input = await import("./dispatcher");
const prefs = await import("@/lib/remote-prefs");
const { SWIPE } = await import("./swipe-presets");
type KeyEvent = import("./keys").KeyEvent;

beforeAll(() => input.useTVInput());
afterEach(() => {
  while (cleanups.length > 1) cleanups.pop()!();
  prefs.setRemotePrefs({ swipes: false, sensitivity: "medium", momentum: true });
  panCalls.length = 0;
});

/** A layer that records what it is offered; it claims everything, or only `claims` keys when given. */
const layer = (id: string, priority: number, swipe?: import("./touchpad").SwipePolicy | false, claims?: string[]) => {
  const got: KeyEvent[] = [];
  input.useKeyLayer({ id, priority, swipe, onKey: (e) => (got.push(e), !claims || claims.includes(e.key)) });
  return got;
};
const pan = (state: string, x: number, y: number, vx = 0, vy = 0) => remote({ eventType: "pan", body: { state, x, y, velocityX: vx, velocityY: vy } });
/** A slow stroke down by `y` root-view points, started clear of the guard after a click (clicks in earlier tests count too). */
const strokeDown = async (y: number) => {
  await Bun.sleep(200);
  pan("Began", 0, 0);
  for (let i = 1; i <= 10; i++) pan("Changed", 0, (y * i) / 10);
};

describe("buttons keep their path", () => {
  test("D-pad, select, menu, play/pause and holds dispatch exactly as before", async () => {
    const got = layer("base", input.LAYER.BASE, SWIPE.list);
    for (const eventType of ["up", "down", "left", "right", "select", "menu", "playPause", "longSelect"]) remote({ eventType, eventKeyAction: 1 });
    remote({ eventType: "longLeft", eventKeyAction: 0 });
    remote({ eventType: "longLeft", eventKeyAction: 1 });
    for (const eventType of ["swipeUp", "focus", "blur", "unexpected"]) remote({ eventType });
    expect(got.map((e) => e.key)).toEqual(["up", "down", "left", "right", "ok", "back", "playPause", "okLong", "leftHold", "holdEnd"]);
    expect(got.every((e) => e.source === undefined)).toBe(true);
  });

  test("with swipes off, pans do nothing and the pan recognizer stays off", async () => {
    const got = layer("base", input.LAYER.BASE, SWIPE.list);
    await strokeDown(900);
    expect(got).toEqual([]);
    expect(panCalls).toEqual([]);
  });
});

describe("touchpad swipes", () => {
  test("a stroke steps the top layer that takes swipes, marked as a swipe, first step fresh", async () => {
    prefs.setRemotePrefs({ swipes: true });
    const base = layer("base", input.LAYER.BASE, SWIPE.list);
    const media = layer("media", input.LAYER.MODAL + 1, undefined, ["playPause"]); // like the player's Play/Pause layer: no swipe policy, so it is skipped for pacing
    await strokeDown(250);
    expect(base).toEqual([{ key: "down", digit: undefined, source: "swipe", fresh: true }]);
    expect(media.map((e) => e.key)).toEqual(["down"]); // offered first, passes it on
  });

  test("a top layer with swipes off blocks them, and turns the pan recognizer off while it is up", async () => {
    prefs.setRemotePrefs({ swipes: true });
    const base = layer("base", input.LAYER.BASE, SWIPE.list);
    expect(panCalls).toEqual(["on"]);
    const modal = layer("setup", input.LAYER.MODAL, false);
    expect(panCalls).toEqual(["on", "off"]);
    await strokeDown(900);
    expect([...base, ...modal]).toEqual([]);
    cleanups.pop()!();
    expect(panCalls).toEqual(["on", "off", "on"]);
  });

  test("an edge click the same way right after a swipe step is swallowed", async () => {
    prefs.setRemotePrefs({ swipes: true });
    const base = layer("base", input.LAYER.BASE, SWIPE.list);
    await strokeDown(250);
    remote({ eventType: "down", eventKeyAction: 1 });
    remote({ eventType: "up", eventKeyAction: 1 });
    expect(base.map((e) => [e.key, e.source])).toEqual([
      ["down", "swipe"],
      ["up", undefined],
    ]);
  });

  test("no swipe steps while a press-and-hold runs", async () => {
    prefs.setRemotePrefs({ swipes: true });
    const base = layer("base", input.LAYER.BASE, SWIPE.list);
    remote({ eventType: "longRight", eventKeyAction: 0 });
    await strokeDown(900);
    remote({ eventType: "longRight", eventKeyAction: 1 });
    expect(base.map((e) => e.key)).toEqual(["rightHold", "holdEnd"]);
  });

  test("turning swipes off turns the pan recognizer off", async () => {
    prefs.setRemotePrefs({ swipes: true });
    layer("base", input.LAYER.BASE, SWIPE.list);
    prefs.setRemotePrefs({ swipes: false });
    expect(panCalls).toEqual(["on", "off"]);
  });

  test("a measuring tool can hold the pan recognizer on with swipes off", async () => {
    layer("trace", input.LAYER.MODAL, false);
    const release = input.holdPanGesture();
    release();
    release();
    expect(panCalls).toEqual(["on", "off"]);
  });
});
