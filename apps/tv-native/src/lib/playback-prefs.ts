import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { api, type PlaybackPrefs, type SubtitleMode } from "./api";

// AsyncStorage is async: hydratePlaybackPrefs() (awaited at launch) seeds this copy so reads stay synchronous.
let stored = "";
const getVal = (_key: string): string => stored;
const setVal = (key: string, value: string): void => {
  stored = value;
  void AsyncStorage.setItem(key, value).catch(() => {});
};

/**
 * The user's playback language preferences (Settings): whether subtitles come on by themselves, in which languages,
 * and SDH. They're per user on the server, so they follow the user to every device; this device keeps a copy
 * (AsyncStorage) that it uses offline and sends on every /media request (the server resolves the track). A change is saved
 * here at once and pushed to the server; one that couldn't be pushed (offline, or an older server) is pushed again at
 * the next sync, and until then it wins over the server's copy.
 */

export type { PlaybackPrefs, SubtitleMode };

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefs = { subtitleMode: "off", subtitleLangs: [], preferSdh: false, audioLangs: [] };

/** Languages offered in Settings, as ISO 639-1 codes (the server accepts any spelling). */
export const LANGUAGES: ReadonlyArray<readonly [code: string, name: string]> = [
  ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["pt", "Portuguese"],
  ["nl", "Dutch"], ["sv", "Swedish"], ["no", "Norwegian"], ["da", "Danish"], ["fi", "Finnish"], ["pl", "Polish"],
  ["cs", "Czech"], ["hu", "Hungarian"], ["ro", "Romanian"], ["el", "Greek"], ["tr", "Turkish"], ["ru", "Russian"],
  ["uk", "Ukrainian"], ["ar", "Arabic"], ["he", "Hebrew"], ["hi", "Hindi"], ["th", "Thai"], ["vi", "Vietnamese"],
  ["id", "Indonesian"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"],
];

export const languageName = (code: string) => LANGUAGES.find(([c]) => c === code)?.[1] ?? code;

export const SUBTITLE_MODE_LABEL: Record<SubtitleMode, string> = {
  off: "Off",
  on: "On",
  "forced-only": "Forced only",
  auto: "Automatic",
};

/** This device's own language, used when the user hasn't chosen subtitle languages. */
export function deviceLanguage(): string {
  try {
    return (Intl.DateTimeFormat().resolvedOptions().locale || "en").split("-")[0]!.toLowerCase();
  } catch {
    return "en";
  }
}

const KEY = "airwave.playbackPrefs";
type Stored = { prefs: PlaybackPrefs; dirty: boolean };
let state: Stored | null = null;
const listeners = new Set<() => void>();

function normalize(p: Partial<PlaybackPrefs> | null | undefined): PlaybackPrefs {
  const modes: SubtitleMode[] = ["off", "on", "forced-only", "auto"];
  return {
    subtitleMode: p?.subtitleMode && modes.includes(p.subtitleMode) ? p.subtitleMode : "off",
    subtitleLangs: Array.isArray(p?.subtitleLangs) ? p.subtitleLangs.filter((l) => typeof l === "string") : [],
    preferSdh: p?.preferSdh === true,
    audioLangs: Array.isArray(p?.audioLangs) ? p.audioLangs.filter((l) => typeof l === "string") : [],
  };
}

function load(): Stored {
  if (state) return state;
  try {
    const raw = JSON.parse(getVal(KEY) || "null") as Partial<Stored> | null;
    state = { prefs: normalize(raw?.prefs), dirty: raw?.dirty === true };
  } catch {
    state = { prefs: { ...DEFAULT_PLAYBACK_PREFS }, dirty: false };
  }
  return state;
}

function save(next: Stored) {
  state = next;
  setVal(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

/** Seed the in-memory copy from AsyncStorage. Awaited at launch. Never throws: a storage failure keeps the defaults. */
export async function hydratePlaybackPrefs(): Promise<void> {
  try {
    stored = (await AsyncStorage.getItem(KEY)) ?? "";
  } catch {
    stored = "";
  }
  state = null;
  listeners.forEach((l) => l());
}

export function getPlaybackPrefs(): PlaybackPrefs {
  return load().prefs;
}

/** Re-render on any change (a local edit or a sync that brought the server's copy). */
export function subscribePlaybackPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current preferences, re-rendering on change. */
export function usePlaybackPrefs(): PlaybackPrefs {
  return useSyncExternalStore(subscribePlaybackPrefs, getPlaybackPrefs);
}

/** What each mode does, for Settings. */
export const SUBTITLE_MODE_HINT: Record<SubtitleMode, string> = {
  off: "Subtitles start off.",
  on: "Subtitles come on in your preferred language whenever a program has it.",
  "forced-only": "Only forced subtitles come on (the ones for foreign-language dialogue).",
  auto: "Subtitles come on when the audio isn't in a language you prefer; otherwise only forced ones.",
};

/** The next language list after toggling `code`: removed if chosen, else added last. */
export function toggleLanguage(langs: readonly string[], code: string): string[] {
  return langs.includes(code) ? langs.filter((l) => l !== code) : [...langs, code];
}

async function push(prefs: PlaybackPrefs): Promise<void> {
  await api.setPlaybackPrefs(prefs);
  // Clean only if nothing changed while the request was out (a newer edit pushes itself).
  if (state?.prefs === prefs) save({ prefs, dirty: false });
}

export function setPlaybackPrefs(patch: Partial<PlaybackPrefs>): void {
  const prefs = { ...load().prefs, ...patch };
  save({ prefs, dirty: true });
  void push(prefs).catch(() => {});
}

/** Bring this device and the server in line: push an edit the server hasn't got, else adopt the server's copy. Best
 *  effort (offline or an older server keeps the local copy). */
export async function syncPlaybackPrefs(): Promise<void> {
  const local = load();
  try {
    if (local.dirty) return await push(local.prefs);
    const remote = await api.playbackPrefs();
    if (remote.prefs && !load().dirty) save({ prefs: normalize(remote.prefs), dirty: false });
  } catch {
    /* keep the local copy */
  }
}

/** The /media query for the preferences: the server applies them while nothing is picked on the channel. */
export function playbackPrefsQuery(): { subMode: SubtitleMode; subLangs: string[]; subSdh: boolean; audioLangs: string[] } {
  const p = getPlaybackPrefs();
  return {
    subMode: p.subtitleMode,
    subLangs: p.subtitleLangs.length ? p.subtitleLangs : [deviceLanguage()],
    subSdh: p.preferSdh,
    audioLangs: p.audioLangs,
  };
}
