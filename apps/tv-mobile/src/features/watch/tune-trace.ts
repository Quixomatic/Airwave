/**
 * What changed the channel, kept on the device so a jump nobody asked for can be traced to its source: the full
 * player's Info panel lists the latest entries, and each one is logged to the console as `[tune]`. Pure (no React
 * Native imports) so it's unit-testable.
 */
export type TuneSource = "pick" | "drawer" | "step" | "full-swipe" | "mini-swipe" | "remote-next" | "remote-previous";

export type TuneTraceEntry = { at: number; source: TuneSource; channel: string | null; ignored?: string };

export const TRACE_LIMIT = 8;

const SOURCE_LABEL: Record<TuneSource, string> = {
  pick: "Picked in the guide",
  drawer: "Channel list",
  step: "Channel step",
  "full-swipe": "Full-screen swipe",
  "mini-swipe": "Docked player swipe",
  "remote-next": "Media control: next",
  "remote-previous": "Media control: previous",
};

export class TuneTrace {
  private items: TuneTraceEntry[] = [];
  constructor(private readonly limit = TRACE_LIMIT) {}

  /** Record one channel change (or, with `ignored`, one that was refused and why). Newest first. */
  record(entry: TuneTraceEntry): TuneTraceEntry {
    this.items = [entry, ...this.items].slice(0, this.limit);
    return entry;
  }

  recent(): TuneTraceEntry[] {
    return this.items;
  }
}

/** One line for an entry, e.g. "18:42:07 · Media control: next → 2" or "… · Media control: next (ignored: paused)". */
export function describeTune(e: TuneTraceEntry, time: (at: number) => string): string {
  const what = SOURCE_LABEL[e.source];
  return e.ignored ? `${time(e.at)} · ${what} (ignored: ${e.ignored})` : `${time(e.at)} · ${what}${e.channel ? ` → ${e.channel}` : ""}`;
}

/** The app's one trace. */
export const tuneTrace = new TuneTrace();
