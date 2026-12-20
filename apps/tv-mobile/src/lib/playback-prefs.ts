// Copied from apps/tv-native/src/lib/playback-prefs.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { api, type PlaybackPrefs, type SubtitleMode } from "./api";
import { getToken } from "./auth";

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
 * the next sync, and until then it wins over the server's copy. The copy belongs to the signed-in account: a different
 * sign-in starts from the defaults and the server's copy, never another account's.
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
/** The most languages a list holds (the server's limit). */
export const MAX_LANGUAGES = 8;

/** Whose copy this is: a fingerprint of the session token (never the token itself). */
function ownerKey(): string {
  const token = getToken() ?? "";
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

type Stored = { prefs: PlaybackPrefs; dirty: boolean; owner: string };
let state: Stored | null = null;
// Bumped by every local edit, so a server copy fetched before one is never adopted over it.
let edits = 0;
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
  const owner = ownerKey();
  if (state?.owner === owner) return state;
  const fresh: Stored = { prefs: { ...DEFAULT_PLAYBACK_PREFS }, dirty: false, owner };
  try {
    const raw = JSON.parse(getVal(KEY) || "null") as Partial<Stored> | null;
    state = raw?.owner === owner ? { prefs: normalize(raw.prefs), dirty: raw.dirty === true, owner } : fresh;
  } catch {
    state = fresh;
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

/** The next language list after toggling `code`: removed if chosen, else added last (unless the list is full). */
export function toggleLanguage(langs: readonly string[], code: string): string[] {
  if (langs.includes(code)) return langs.filter((l) => l !== code);
  return langs.length >= MAX_LANGUAGES ? [...langs] : [...langs, code];
}

// One write at a time, always of the latest copy, so the server can't end up with an older edit than this device.
let pushing: Promise<void> | null = null;
let pushAgain = false;

function push(): Promise<void> {
  if (pushing) {
    pushAgain = true;
    return pushing;
  }
  pushing = (async () => {
    try {
      do {
        pushAgain = false;
        const sent = load();
        if (!sent.dirty) break;
        await api.setPlaybackPrefs(sent.prefs);
        // Clean only if nothing changed while the request was out; otherwise the loop sends the newer copy.
        if (state === sent) save({ ...sent, dirty: false });
      } while (pushAgain);
    } finally {
      pushing = null;
    }
  })();
  return pushing;
}

export function setPlaybackPrefs(patch: Partial<PlaybackPrefs>): void {
  const current = load();
  edits++;
  save({ ...current, prefs: { ...current.prefs, ...patch }, dirty: true });
  void push().catch(() => {});
}

/** Bring this device and the server in line: push an edit the server hasn't got, else adopt the server's copy. Best
 *  effort (offline or an older server keeps the local copy). */
export async function syncPlaybackPrefs(): Promise<void> {
  const local = load();
  try {
    if (local.dirty) return await push();
    const before = edits;
    const remote = await api.playbackPrefs();
    // Adopt it only for the same account, and only if nothing was edited while the request was out.
    const now = load();
    if (remote.prefs && edits === before && now === local && !now.dirty) save({ ...now, prefs: normalize(remote.prefs) });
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
