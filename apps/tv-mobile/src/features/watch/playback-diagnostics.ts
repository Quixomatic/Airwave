// Copied from apps/tv-native/src/features/watch/playback-diagnostics.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
/**
 * Client-side context attached to a PROBLEM play-log row (freeze / error / no frames) as `diagnostics`, so the
 * server's "Copy for GitHub" report can tell a freeze at a program change from one mid-program. Pure (no React
 * Native imports) so it's unit-testable. A server that predates the `diagnostics` column simply ignores the
 * field; healthy rows never carry it.
 */

/** How many recent player events ride along with a problem row. */
export const EVENT_LIMIT = 20;

export const PROBLEM_OUTCOMES = new Set(["stalled", "error", "not_decoding"]);

export type PlayerEvent = { at: number; e: string; n: number };

/** A small ring buffer of timestamped player events (load, first frame, buffering, EOF, errors, rollovers).
 *  A repeat of the latest event is counted instead of appended, so a per-tick retry (e.g. a rollover that
 *  keeps being attempted while a program change is stuck) can't push everything else out.
 *
 *  The buffer is bound to the session it was recorded under (server + credentials): noting or reading under a
 *  different session discards it, so a problem snapshot never carries events from a previous sign-in or server. */
export class EventLog {
  private items: PlayerEvent[] = [];
  private session: string | null = null;
  constructor(private readonly limit = EVENT_LIMIT) {}

  clear(): void {
    this.items = [];
    this.session = null;
  }

  private bind(session: string): void {
    if (session !== this.session) {
      this.items = [];
      this.session = session;
    }
  }

  note(e: string, session: string, at = Date.now()): void {
    this.bind(session);
    const last = this.items[this.items.length - 1];
    if (last && last.e === e) {
      last.n += 1;
      return;
    }
    this.items.push({ at, e, n: 1 });
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
  }

  /** Oldest first, each as seconds before `now` (negative = in the past, first occurrence), rounded to 0.1s.
   *  Empty when `session` isn't the one the events were recorded under. */
  snapshot(session: string, now = Date.now()): { t: number; e: string }[] {
    this.bind(session);
    return this.items.map(({ at, e, n }) => ({ t: Math.round((at - now) / 100) / 10, e: n > 1 ? `${e} ×${n}` : e }));
  }
}

/** Identifies the session events belong to: the server plus the credential in use. Kept in memory only. */
export const sessionKey = (serverUrl: string, token: string | null): string => `${serverUrl}\n${token ?? ""}`;

export type DiagnosticsSnapshot = {
  appVersion: string;
  os: string;
  osVersion: string;
  kind: "PROGRAM" | "BUMPER" | null;
  /** Timeline position (s since epoch) and the current slot's bounds — null outside a slot. */
  effectiveS: number | null;
  slotStartS: number | null;
  slotEndS: number | null;
  /** mpv's media position + the loaded file's reported duration (0 = unknown). */
  positionS: number;
  mediaDurationS: number;
  offsetS: number | null;
  paused: boolean;
  buffering: boolean;
  transitioning: boolean;
  baselineReady: boolean | null;
  msSinceProgress: number | null;
  mode: string | null;
  events: { t: number; e: string }[];
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Shape the snapshot into the JSON sent as `diagnostics` (derived fields precomputed for the report). */
export function buildDiagnostics(s: DiagnosticsSnapshot): Record<string, unknown> {
  const inSlot = s.effectiveS != null && s.slotStartS != null && s.slotEndS != null;
  return {
    appVersion: s.appVersion,
    os: `${s.os} ${s.osVersion}`.trim(),
    slot: s.kind,
    programPositionS: inSlot ? r1(s.effectiveS! - s.slotStartS!) : null,
    programRemainingS: inSlot ? r1(s.slotEndS! - s.effectiveS!) : null,
    slotDurationS: inSlot ? r1(s.slotEndS! - s.slotStartS!) : null,
    mediaPositionS: r1(s.positionS),
    mediaDurationS: s.mediaDurationS > 0 ? r1(s.mediaDurationS) : null,
    openedAtOffsetS: s.offsetS,
    mode: s.mode,
    paused: s.paused,
    buffering: s.buffering,
    programChangeInProgress: s.transitioning,
    baselineReady: s.baselineReady,
    sinceLastProgressS: s.msSinceProgress != null ? r1(s.msSinceProgress / 1000) : null,
    events: s.events,
  };
}
