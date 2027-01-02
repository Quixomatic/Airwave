/**
 * The assistant's rich cards as data. The tools answer the model in their own shapes (packages/api
 * services/agent/tools.ts) and know nothing about cards, so a card is read from a call's name, what it was called with
 * and what it answered. Everything is read defensively: a conversation from the history may hold any older shape, and a
 * call this version can't read simply has no card.
 */

export type Mode = "filter" | "membership" | "manual";

export type FilterTree =
  | { type: "condition"; field: string; op: string; value: string }
  | { type: "group"; combinator: "and" | "or"; children: FilterTree[] };

/** Where a card's artwork comes from: the proxy of a saved channel, or of a media source. */
export type Art = { channelId?: string; sourceId?: string };

export type MediaTile = { key: string; title: string; detail: string | null; thumb: string | null; badge: string | null; show: boolean };
export type ItemRow = { key: string; title: string; detail: string | null; thumb: string | null; available: boolean };
export type ChannelRow = { id: string; number: number | null; name: string; enabled: boolean; mode: Mode | null; packageName: string | null; aiGenerated: boolean; icon: string | null; tint: string | null };
export type Fact = { label: string; value: string };
export type Change = { label: string; from: string | null; to: string };
export type MembershipSource = { type: "playlist" | "collection"; key: string; title: string | null };
/** How a record stands after a write, or what a proposed write would do to it. */
export type Outcome = "create" | "update" | "delete";

export type MediaCard = {
  kind: "media";
  heading: string;
  totalItems: number;
  showCount: number;
  movieCount: number;
  tiles: MediaTile[];
  more: number;
  art: Art;
  filter: FilterTree | null;
};
export type ChannelCard = {
  kind: "channel";
  id: string | null;
  name: string | null;
  number: number | null;
  enabled: boolean | null;
  mode: Mode | null;
  icon: string | null;
  tint: string | null;
  packageIcon: string | null;
  packageTint: string | null;
  description: string | null;
  aiGenerated: boolean;
  outcome: Outcome | null;
  facts: Fact[];
  changes: Change[];
  filter: FilterTree | null;
  sources: MembershipSource[];
  items: ItemRow[];
  itemCount: number | null;
  art: Art;
};
export type ChannelsCard = { kind: "channels"; rows: ChannelRow[] };
export type PackageCard = {
  kind: "package";
  id: string | null;
  name: string | null;
  description: string | null;
  icon: string | null;
  tint: string | null;
  aiGenerated: boolean;
  outcome: Outcome | null;
  channelCount: number | null;
  channels: ChannelRow[];
  changes: Change[];
};
export type PackagesCard = { kind: "packages"; rows: { id: string; name: string; description: string | null; channelCount: number; aiGenerated: boolean }[] };
export type LibraryCard = { kind: "library"; sources: { id: string | null; name: string | null; libraries: { name: string; type: string }[]; counts: { movies: number; shows: number; episodes: number } }[] };
export type ValuesCard = { kind: "values"; field: string; values: string[]; more: number };
export type CollectionsCard = { kind: "collections"; of: "playlists" | "collections"; rows: { key: string; title: string; count: number; smart: boolean; library: string | null }[] };
export type EpisodesCard = { kind: "episodes"; seasons: { season: number; episodes: { key: string; title: string; episode: number | null }[] }[] };
export type ItemsCard = { kind: "items"; count: number; rows: ItemRow[]; more: number; art: Art };
export type ResultCard = { kind: "result"; tone: "default" | "danger"; title: string; facts: Fact[]; changes: Change[]; rows: ChannelRow[] };

export type AssistantCard =
  | MediaCard
  | ChannelCard
  | ChannelsCard
  | PackageCard
  | PackagesCard
  | LibraryCard
  | ValuesCard
  | CollectionsCard
  | EpisodesCard
  | ItemsCard
  | ResultCard;
export type CardKind = AssistantCard["kind"];

/** What the app knows of a channel or package by its id (the tools' writes mostly answer with the id alone). */
export type ChannelLook = {
  id: string;
  name: string;
  number: number | null;
  enabled: boolean;
  icon: string | null;
  tint: string | null;
  aiGenerated: boolean;
  packageId: string | null;
  packageName: string | null;
  packageIcon: string | null;
  packageTint: string | null;
};
export type PackageLook = { id: string; name: string; description: string | null; icon: string | null; tint: string | null; aiGenerated: boolean; channelCount: number | null };
export type Lookups = { channel: (id: string) => ChannelLook | undefined; package: (id: string) => PackageLook | undefined };
export const NO_LOOKUPS: Lookups = { channel: () => undefined, package: () => undefined };

/* ---------------- reading unknown values ---------------- */

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const recs = (v: unknown): Rec[] =>
  list(v).flatMap((x) => {
    const r = rec(x);
    return r ? [r] : [];
  });
const MODES = new Set<string>(["filter", "membership", "manual"]);
const mode = (v: unknown): Mode | null => (typeof v === "string" && MODES.has(v) ? (v as Mode) : null);

export const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/** The most tiles, rows and values a card holds; the rest is a count. */
export const TILE_CAP = 24;
export const ROW_CAP = 50;
export const VALUE_CAP = 60;

const capped = <T,>(all: T[], cap: number): { shown: T[]; more: number } => ({ shown: all.slice(0, cap), more: Math.max(0, all.length - cap) });

/* ---------------- filters ---------------- */

/** A filter as the tools take it, or null for none or for one this version can't read. */
export function filterTree(value: unknown): FilterTree | null {
  const node = rec(value);
  if (!node) return null;
  if (node.type === "group") {
    const children = list(node.children).flatMap((child) => filterTree(child) ?? []);
    return children.length ? { type: "group", combinator: node.combinator === "or" ? "or" : "and", children } : null;
  }
  const field = str(node.field);
  const op = str(node.op);
  if (!field || !op) return null;
  const v = node.value;
  return { type: "condition", field, op, value: typeof v === "string" ? v : v === undefined || v === null ? "" : String(v) };
}

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  audienceRating: "Audience rating",
  criticRating: "Critic rating",
  userRating: "Personal rating",
  addedWithin: "Added within (days)",
  viewCount: "Play count",
  lastViewedAt: "Last watched",
  contentRatingAge: "Common Sense age",
  editionTitle: "Edition",
  location: "Folder",
  hdr: "HDR",
  dovi: "Dolby Vision",
  trash: "In trash",
};
/** "contentRating" as "Content rating", "show.genre" as "Genre". */
export function fieldLabel(field: string): string {
  const key = field.split(".").at(-1) ?? field;
  const known = FIELD_LABELS[key];
  if (known) return known;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const OP_LABELS: Record<string, string> = {
  is: "is",
  isNot: "is not",
  gte: "≥",
  lte: "≤",
  contains: "contains",
  notContains: "does not contain",
  equals: "is exactly",
  notEquals: "is not exactly",
  beginsWith: "begins with",
  endsWith: "ends with",
};
export const opLabel = (op: string): string => OP_LABELS[op] ?? op;

/* ---------------- media ---------------- */

const episodeCode = (season: number | null, episode: number | null): string | null =>
  season === null && episode === null ? null : `${season === null ? "" : `S${String(season).padStart(2, "0")}`}${episode === null ? "" : `E${String(episode).padStart(2, "0")}`}`;

/** A preview item (a PlexItem; a show carries its episode and season counts) as a poster tile. */
function mediaTile(item: Rec, i: number): MediaTile {
  const guide = rec(item.guide) ?? {};
  const title = str(item.title) ?? str(guide.title) ?? "Untitled";
  const episodes = num(item.episodes);
  const year = num(item.year) ?? num(guide.year);
  // A single episode (a verbose preview): under its show's poster, with its number.
  if (guide.type === "episode" || str(guide.showTitle)) {
    const code = episodeCode(num(guide.season), num(guide.episode));
    return {
      key: str(item.ratingKey) ?? `i${i}`,
      title: str(guide.showTitle) ?? title,
      detail: [code, str(guide.showTitle) ? title : null].filter(Boolean).join(" · ") || null,
      thumb: str(guide.showThumb) ?? str(guide.thumb),
      badge: null,
      show: true,
    };
  }
  const show = episodes !== null || guide.type === "show";
  const seasons = num(item.seasons);
  return {
    key: str(item.ratingKey) ?? `i${i}`,
    title,
    detail: show ? (seasons !== null ? plural(seasons, "season") : null) : year !== null ? String(year) : null,
    thumb: str(guide.thumb),
    badge: episodes !== null ? plural(episodes, "ep") : null,
    show,
  };
}

function mediaCard(output: unknown, heading: string, art: Art, filter: FilterTree | null): MediaCard | null {
  const out = rec(output);
  const total = num(out?.totalItems);
  if (!out || total === null) return null;
  const { shown, more } = capped(recs(out.items), TILE_CAP);
  return { kind: "media", heading, totalItems: total, showCount: num(out.showCount) ?? 0, movieCount: num(out.movieCount) ?? 0, tiles: shown.map(mediaTile), more, art, filter };
}

const itemRow = (item: Rec, i: number): ItemRow => {
  const code = episodeCode(num(item.season), num(item.episode));
  const type = str(item.type);
  return {
    key: str(item.ratingKey) ?? `i${i}`,
    title: str(item.title) ?? "Untitled",
    detail: [str(item.showTitle), code].filter(Boolean).join(" · ") || (type && type !== "unknown" ? type.charAt(0).toUpperCase() + type.slice(1) : null),
    thumb: str(item.thumb),
    available: item.available !== false,
  };
};

/* ---------------- channels and packages ---------------- */

const channelRow = (row: Rec, looks: Lookups): ChannelRow | null => {
  const id = str(row.id);
  if (!id) return null;
  const look = looks.channel(id);
  return {
    id,
    number: num(row.number) ?? look?.number ?? null,
    name: str(row.name) ?? look?.name ?? "Channel",
    enabled: typeof row.enabled === "boolean" ? row.enabled : (look?.enabled ?? true),
    mode: mode(row.mode),
    packageName: str(rec(row.package)?.name) ?? look?.packageName ?? null,
    aiGenerated: row.aiGenerated === true || (row.aiGenerated === undefined && look?.aiGenerated === true),
    // A channel without its own icon or color wears its package's.
    icon: look?.icon ?? look?.packageIcon ?? null,
    tint: look?.tint ?? look?.packageTint ?? null,
  };
};

const ORDERING: Record<string, string> = { SHUFFLE: "Shuffle", IN_ORDER: "In order", BY_AIR_DATE: "By air date" };
const MEDIA_TYPES: Record<string, string> = { movie: "Movies", show: "TV shows" };
const yesNo = (v: boolean) => (v ? "Yes" : "No");
const mediaTypes = (v: unknown): string | null =>
  list(v)
    .map((t) => MEDIA_TYPES[String(t)] ?? String(t))
    .join(", ") || null;
const sourcesOf = (v: unknown): MembershipSource[] =>
  recs(v).flatMap((s) => {
    const key = str(s.key);
    return key ? [{ type: s.type === "collection" ? ("collection" as const) : ("playlist" as const), key, title: str(s.title) }] : [];
  });
const sortOf = (field: unknown, dir: unknown): string | null => (str(field) ? `${fieldLabel(str(field)!)}${dir === "desc" ? ", descending" : ""}` : null);

const blankChannel = (): ChannelCard => ({
  kind: "channel",
  id: null,
  name: null,
  number: null,
  enabled: null,
  mode: null,
  icon: null,
  tint: null,
  packageIcon: null,
  packageTint: null,
  description: null,
  aiGenerated: false,
  outcome: null,
  facts: [],
  changes: [],
  filter: null,
  sources: [],
  items: [],
  itemCount: null,
  art: {},
});

/** A channel the app already knows, as the start of its card. */
function knownChannel(id: string | null, looks: Lookups): ChannelCard {
  const look = id ? looks.channel(id) : undefined;
  return {
    ...blankChannel(),
    id,
    name: look?.name ?? null,
    number: look?.number ?? null,
    enabled: look?.enabled ?? null,
    icon: look?.icon ?? null,
    tint: look?.tint ?? null,
    packageIcon: look?.packageIcon ?? null,
    packageTint: look?.packageTint ?? null,
    aiGenerated: look?.aiGenerated ?? false,
    art: id ? { channelId: id } : {},
  };
}

const facts = (pairs: [string, string | null | undefined][]): Fact[] => pairs.flatMap(([label, value]) => (value ? [{ label, value }] : []));

const packageName = (id: unknown, looks: Lookups): string | null => (id === null ? "None" : str(id) ? (looks.package(str(id)!)?.name ?? "A package") : null);

/** get_channel's answer. */
function channelRecord(output: unknown, looks: Lookups): ChannelCard | null {
  const out = rec(output);
  const id = str(out?.id);
  if (!out || !id) return null;
  const pkg = rec(out.package);
  const base = knownChannel(id, looks);
  const m = mode(out.mode);
  return {
    ...base,
    name: str(out.name) ?? base.name,
    number: num(out.number) ?? base.number,
    enabled: typeof out.enabled === "boolean" ? out.enabled : base.enabled,
    mode: m,
    icon: str(out.icon) ?? base.icon,
    tint: str(out.tint) ?? base.tint,
    description: str(out.description),
    aiGenerated: out.aiGenerated === true,
    facts: facts([
      ["Package", str(pkg?.name)],
      ["Content", m === "filter" ? mediaTypes(out.mediaTypes) : null],
      ["Plays", ORDERING[String(out.ordering)] ?? null],
      ["Sorted by", out.ordering === "SHUFFLE" ? null : sortOf(out.sortField, out.sortDir)],
    ]),
    filter: filterTree(out.filter),
    sources: sourcesOf(out.sources),
    items: recs(out.manualSample).map(itemRow),
    itemCount: num(out.manualItemCount),
  };
}

/** create_channel: what it was called with, and the number it got. */
function channelCreated(input: unknown, output: unknown, looks: Lookups): ChannelCard | null {
  const inp = rec(input);
  if (!inp) return null;
  const out = rec(output);
  const id = str(out?.id);
  const sources = sourcesOf(inp.sources);
  const keys = list(inp.manualItemKeys);
  const m: Mode = keys.length ? "manual" : sources.length ? "membership" : "filter";
  const pkg = str(inp.packageId) ? looks.package(str(inp.packageId)!) : undefined;
  return {
    ...blankChannel(),
    id,
    name: str(inp.name),
    number: num(out?.number) ?? num(inp.number),
    enabled: typeof inp.enabled === "boolean" ? inp.enabled : true,
    mode: m,
    icon: str(inp.icon),
    tint: str(inp.tint),
    packageIcon: pkg?.icon ?? null,
    packageTint: pkg?.tint ?? null,
    description: str(inp.description),
    aiGenerated: true,
    outcome: "create",
    facts: facts([
      ["Package", str(inp.packageId) ? (pkg?.name ?? "A package") : null],
      ["Content", m === "filter" ? mediaTypes(inp.mediaTypes) : null],
      ["Plays", ORDERING[String(inp.ordering ?? "SHUFFLE")] ?? null],
      ["Sorted by", inp.ordering && inp.ordering !== "SHUFFLE" ? sortOf(inp.sortField, inp.sortDir) : null],
      ["Callsign", str(inp.callsign)],
    ]),
    filter: m === "filter" ? filterTree(inp.filter) : null,
    sources: m === "membership" ? sources : [],
    itemCount: m === "manual" ? keys.length : null,
    art: id ? { channelId: id } : {},
  };
}

/**
 * update_channel: the fields it was called with, against what the app knew before. Once the write is `done` the
 * lookups hold the new values (or a later write's), so the before-values show only until then.
 */
function channelUpdated(input: unknown, looks: Lookups, done: boolean): ChannelCard | null {
  const inp = rec(input);
  const id = str(inp?.id);
  if (!inp || !id) return null;
  const known = looks.channel(id);
  const look = done ? undefined : known;
  const base = knownChannel(id, looks);
  const changes: Change[] = [];
  const change = (label: string, to: string | null, from: string | null = null) => {
    if (to !== null) changes.push({ label, from: from === to ? null : from, to });
  };
  change("Name", str(inp.name), look?.name ?? null);
  change("Number", num(inp.number) !== null ? String(inp.number) : null, look?.number != null ? String(look.number) : null);
  if (typeof inp.enabled === "boolean") change("Enabled", yesNo(inp.enabled), look ? yesNo(look.enabled) : null);
  if (inp.packageId !== undefined) change("Package", packageName(inp.packageId, looks), look ? (look.packageName ?? "None") : null);
  if (inp.callsign !== undefined) change("Callsign", str(inp.callsign) ?? "None");
  if (inp.description !== undefined) change("Description", str(inp.description) ?? "None");
  if (inp.icon !== undefined) change("Icon", (str(inp.icon) ?? "None").replace(/^[a-z]+:/, ""));
  if (inp.tint !== undefined) change("Color", str(inp.tint) ?? "None");
  change("Plays", ORDERING[String(inp.ordering)] ?? null);
  change("Sorted by", sortOf(inp.sortField, inp.sortDir));
  // The direction can change on its own.
  if (!str(inp.sortField) && (inp.sortDir === "asc" || inp.sortDir === "desc")) change("Sort direction", inp.sortDir === "desc" ? "Descending" : "Ascending");
  change("Content", mediaTypes(inp.mediaTypes));
  return {
    ...base,
    // Before the write the name it has; after it, the name it was given (the lookups catch up a moment later).
    name: (done ? str(inp.name) : null) ?? known?.name ?? str(inp.name),
    // The tile shows the channel as it will be.
    icon: inp.icon !== undefined ? str(inp.icon) : base.icon,
    tint: inp.tint !== undefined ? str(inp.tint) : base.tint,
    outcome: "update",
    changes,
    filter: filterTree(inp.filter),
  };
}

/** A write to a channel's members: the channel, and what goes in or out. */
function channelMembers(input: unknown, output: unknown, looks: Lookups, what: "sources" | "items", adding: boolean): ChannelCard | null {
  const inp = rec(input);
  const id = str(inp?.id);
  if (!inp || !id) return null;
  const out = rec(output);
  const base: ChannelCard = { ...knownChannel(id, looks), mode: what === "sources" ? "membership" : "manual", outcome: "update" };
  if (what === "items") {
    const n = list(inp.itemKeys).length;
    const count = num(out?.count);
    return { ...base, facts: facts([[adding ? "Adding" : "Removing", plural(n, "item")], ["Items now", count !== null ? count.toLocaleString("en-US") : null]]) };
  }
  if (out) return { ...base, sources: sourcesOf(out.sources) };
  const named = adding ? sourcesOf(inp.sources) : [];
  return { ...base, sources: named, facts: adding ? [] : [{ label: "Removing", value: plural(list(inp.keys).length, "source") }] };
}

const blankPackage = (): PackageCard => ({ kind: "package", id: null, name: null, description: null, icon: null, tint: null, aiGenerated: false, outcome: null, channelCount: null, channels: [], changes: [] });

function knownPackage(id: string | null, looks: Lookups): PackageCard {
  const look = id ? looks.package(id) : undefined;
  return { ...blankPackage(), id, name: look?.name ?? null, description: look?.description ?? null, icon: look?.icon ?? null, tint: look?.tint ?? null, aiGenerated: look?.aiGenerated ?? false, channelCount: look?.channelCount ?? null };
}

function packageRecord(output: unknown, looks: Lookups): PackageCard | null {
  const out = rec(output);
  const id = str(out?.id);
  if (!out || !id) return null;
  const channels = recs(out.channels).flatMap((row) => channelRow(row, looks) ?? []);
  return { ...knownPackage(id, looks), name: str(out.name), description: str(out.description), icon: str(out.icon), tint: str(out.tint), aiGenerated: out.aiGenerated === true, channelCount: channels.length, channels };
}

function packageWritten(input: unknown, output: unknown, looks: Lookups, outcome: Outcome, done: boolean): PackageCard | null {
  const inp = rec(input);
  if (!inp) return null;
  const id = str(inp.id) ?? str(rec(output)?.id);
  const base = knownPackage(id, looks);
  if (outcome === "delete") return id ? { ...base, outcome } : null;
  if (outcome === "create") return { ...base, name: str(inp.name), description: str(inp.description), icon: str(inp.icon), tint: str(inp.tint), aiGenerated: true, outcome, channelCount: null };
  const look = id ? looks.package(id) : undefined;
  const changes: Change[] = [];
  const name = str(inp.name);
  // As for a channel: the name it had shows only until the write is done.
  if (name) changes.push({ label: "Name", from: !done && look && look.name !== name ? look.name : null, to: name });
  if (inp.description !== undefined) changes.push({ label: "Description", from: null, to: str(inp.description) ?? "None" });
  if (inp.icon !== undefined) changes.push({ label: "Icon", from: null, to: (str(inp.icon) ?? "None").replace(/^[a-z]+:/, "") });
  if (inp.tint !== undefined) changes.push({ label: "Color", from: null, to: str(inp.tint) ?? "None" });
  return { ...base, name: (done ? name : null) ?? look?.name ?? name, icon: inp.icon !== undefined ? str(inp.icon) : base.icon, tint: inp.tint !== undefined ? str(inp.tint) : base.tint, outcome, changes };
}

/** A row for each channel named, once: the model can give an id twice. */
const rowsOfIds = (ids: unknown, looks: Lookups): ChannelRow[] => [...new Set(list(ids).filter((id): id is string => typeof id === "string"))].flatMap((id) => channelRow({ id }, looks) ?? []);

/* ---------------- a call's card ---------------- */

type Reader = (call: { input: unknown; output: unknown; done: boolean }, looks: Lookups) => AssistantCard | null;

const preview =
  (heading: string, art: (input: Rec) => Art): Reader =>
  ({ input, output }) => {
    const inp = rec(input) ?? {};
    return mediaCard(output, heading, art(inp), filterTree(inp.filter));
  };
const bySource = (input: Rec): Art => (str(input.mediaSourceId) ? { sourceId: str(input.mediaSourceId)! } : {});

const READERS: Record<string, Reader> = {
  preview_filter: preview("Filter preview", bySource),
  preview_membership: preview("Playlists & collections preview", bySource),
  preview_manual: preview("Hand-picked preview", bySource),
  preview_channel: (call, looks) => {
    const id = str(rec(call.input)?.id);
    return mediaCard(call.output, id ? (looks.channel(id)?.name ?? "Channel preview") : "Channel preview", id ? { channelId: id } : {}, null);
  },
  search_titles: (call) => {
    const inp = rec(call.input) ?? {};
    const card = mediaCard(call.output, str(inp.query) ? `Titles matching “${str(inp.query)}”` : "Matching titles", bySource(inp), null);
    // A search that found nothing is told in words; an empty card for each title tried would only be noise.
    return card && card.totalItems > 0 ? card : null;
  },

  list_channels: ({ output }, looks) => {
    const rows = recs(output).flatMap((row) => channelRow(row, looks) ?? []);
    return Array.isArray(output) ? { kind: "channels", rows } : null;
  },
  get_channel: ({ output }, looks) => channelRecord(output, looks),
  list_channel_items: ({ input, output }) => {
    const out = rec(output);
    if (!out || !Array.isArray(out.items)) return null;
    const { shown, more } = capped(recs(out.items), ROW_CAP);
    const id = str(rec(input)?.id);
    return { kind: "items", count: num(out.count) ?? shown.length + more, rows: shown.map(itemRow), more, art: id ? { channelId: id } : {} };
  },
  list_packages: ({ output }) =>
    Array.isArray(output)
      ? {
          kind: "packages",
          rows: recs(output).flatMap((p) =>
            str(p.id) ? [{ id: str(p.id)!, name: str(p.name) ?? "Package", description: str(p.description), channelCount: num(p.channelCount) ?? 0, aiGenerated: p.aiGenerated === true }] : [],
          ),
        }
      : null,
  get_package: ({ output }, looks) => packageRecord(output, looks),

  list_media_sources: ({ output }) => {
    if (!Array.isArray(output)) return null;
    return {
      kind: "library",
      sources: recs(output).map((s) => {
        const counts = rec(s.itemCounts) ?? {};
        return {
          id: str(s.id),
          name: str(s.name),
          libraries: recs(s.libraries).flatMap((l) => (str(l.name) ? [{ name: str(l.name)!, type: str(l.type) ?? "" }] : [])),
          counts: { movies: num(counts.movie) ?? 0, shows: num(counts.show) ?? 0, episodes: num(counts.episode) ?? 0 },
        };
      }),
    };
  },
  library_overview: ({ output }) => {
    const out = rec(output);
    if (!out || num(out.movies) === null) return null;
    return { kind: "library", sources: [{ id: null, name: null, libraries: [], counts: { movies: num(out.movies) ?? 0, shows: num(out.shows) ?? 0, episodes: num(out.episodes) ?? 0 } }] };
  },
  discover_field_values: ({ output }) => {
    const out = rec(output);
    const field = str(out?.field);
    if (!out || !field || !Array.isArray(out.values)) return null;
    const { shown, more } = capped(out.values.filter((v): v is string => typeof v === "string"), VALUE_CAP);
    return shown.length ? { kind: "values", field, values: shown, more } : null;
  },
  list_playlists: ({ output }) =>
    Array.isArray(output)
      ? { kind: "collections", of: "playlists", rows: recs(output).flatMap((p) => (str(p.key) ? [{ key: str(p.key)!, title: str(p.title) ?? "Playlist", count: num(p.itemCount) ?? 0, smart: p.smart === true, library: null }] : [])) }
      : null,
  list_collections: ({ output }) =>
    Array.isArray(output)
      ? { kind: "collections", of: "collections", rows: recs(output).flatMap((c) => (str(c.key) ? [{ key: str(c.key)!, title: str(c.title) ?? "Collection", count: num(c.childCount) ?? 0, smart: c.smart === true, library: str(c.library) }] : [])) }
      : null,
  show_episodes: ({ output }) => {
    if (!Array.isArray(output) || output.length === 0) return null;
    return {
      kind: "episodes",
      seasons: recs(output).map((s) => ({
        season: num(s.season) ?? 0,
        episodes: recs(s.episodes).map((e, i) => ({ key: str(e.ratingKey) ?? `e${i}`, title: str(e.title) ?? "Episode", episode: num(e.episode) })),
      })),
    };
  },

  create_channel: ({ input, output }, looks) => channelCreated(input, output, looks),
  update_channel: ({ input, done }, looks) => channelUpdated(input, looks, done),
  delete_channel: ({ input }, looks) => {
    const id = str(rec(input)?.id);
    return id ? { ...knownChannel(id, looks), outcome: "delete", art: {} } : null;
  },
  add_channel_sources: ({ input, output }, looks) => channelMembers(input, output, looks, "sources", true),
  remove_channel_sources: ({ input, output }, looks) => channelMembers(input, output, looks, "sources", false),
  add_channel_items: ({ input, output }, looks) => channelMembers(input, output, looks, "items", true),
  remove_channel_items: ({ input, output }, looks) => channelMembers(input, output, looks, "items", false),
  update_channels: ({ input, output }, looks) => {
    const inp = rec(input);
    if (!inp) return null;
    const rows = rowsOfIds(inp.ids, looks);
    const changes: Change[] = [];
    if (inp.packageId !== undefined) changes.push({ label: "Package", from: null, to: packageName(inp.packageId, looks) ?? "None" });
    if (typeof inp.enabled === "boolean") changes.push({ label: "Enabled", from: null, to: yesNo(inp.enabled) });
    // Once done, the number the server says it changed: an id given twice, or one that is gone, doesn't count.
    const updated = num(rec(output)?.updated);
    return { kind: "result", tone: "default", title: plural(updated ?? rows.length, "channel"), facts: [], changes, rows };
  },
  renumber_channels: ({ input, done }, looks) => {
    const mapping = recs(rec(input)?.mapping);
    if (!mapping.length) return null;
    const changes = mapping.flatMap((m) => {
      const id = str(m.channelId);
      const to = num(m.number);
      if (!id || to === null) return [];
      const look = looks.channel(id);
      return [{ label: look?.name ?? "Channel", from: !done && look?.number != null && look.number !== to ? String(look.number) : null, to: String(to) }];
    });
    return { kind: "result", tone: "default", title: `New numbers for ${plural(changes.length, "channel")}`, facts: [], changes, rows: [] };
  },
  create_package: ({ input, output, done }, looks) => packageWritten(input, output, looks, "create", done),
  update_package: ({ input, output, done }, looks) => packageWritten(input, output, looks, "update", done),
  delete_package: ({ input, output, done }, looks) => packageWritten(input, output, looks, "delete", done),
  clear_ai_generated: ({ input, output, done }) => {
    const scope = str(rec(input)?.scope) ?? "both";
    const title = scope === "channels" ? "Every AI-made channel" : scope === "packages" ? "Every AI-made package" : "Every AI-made channel and package";
    const out = rec(output);
    if (!done || !out) return { kind: "result", tone: "danger", title, facts: [], changes: [], rows: [] };
    const kept = recs(out.packagesKept).flatMap((p) => str(p.name) ?? []);
    return {
      kind: "result",
      tone: "danger",
      title,
      facts: facts([
        ["Channels deleted", scope === "packages" ? null : String(num(out.channelsDeleted) ?? 0)],
        ["Packages deleted", scope === "channels" ? null : String(num(out.packagesDeleted) ?? 0)],
        ["Packages kept", kept.length ? kept.join(", ") : null],
      ]),
      changes: [],
      rows: [],
    };
  },
};

/** Whether a tool changes something (it asks first), by its card's reader. */
const WRITES = new Set([
  "create_channel",
  "update_channel",
  "delete_channel",
  "add_channel_sources",
  "remove_channel_sources",
  "add_channel_items",
  "remove_channel_items",
  "update_channels",
  "renumber_channels",
  "create_package",
  "update_package",
  "delete_package",
  "clear_ai_generated",
]);
export const isWrite = (tool: string): boolean => WRITES.has(tool);

/**
 * The card of a call. A read has one once it answered. A write has one from the call on (what it would do, from what
 * it was called with), then with its result.
 */
export function cardOf(tool: string, call: { input: unknown; output?: unknown; done: boolean }, looks: Lookups = NO_LOOKUPS): AssistantCard | null {
  const reader = Object.hasOwn(READERS, tool) ? READERS[tool] : undefined;
  if (!reader || (!call.done && !isWrite(tool))) return null;
  try {
    return reader({ input: call.input, output: call.done ? call.output : undefined, done: call.done }, looks);
  } catch {
    return null;
  }
}

/* ---------------- approvals ---------------- */

export type ApprovalWords = { title: string; confirm: string; danger: boolean };

const quoted = (name: string | null | undefined, fallback: string) => (name ? `“${name}”` : fallback);

/** What a write asks the person, in words. Null for a tool this version doesn't know. */
export function approvalWords(tool: string, input: unknown, looks: Lookups = NO_LOOKUPS): ApprovalWords | null {
  const inp = rec(input) ?? {};
  const channel = quoted(str(inp.id) ? looks.channel(str(inp.id)!)?.name : null, "this channel");
  const pkg = quoted(str(inp.id) ? looks.package(str(inp.id)!)?.name : null, "this package");
  switch (tool) {
    case "create_channel":
      return { title: `Create the channel ${quoted(str(inp.name), "")}?`.replace(" ?", "?"), confirm: "Create channel", danger: false };
    case "update_channel":
      return { title: `Update ${channel}?`, confirm: "Update channel", danger: false };
    case "delete_channel":
      return { title: `Delete ${channel}?`, confirm: "Delete channel", danger: true };
    case "add_channel_sources":
      return { title: `Add ${plural(list(inp.sources).length, "source")} to ${channel}?`, confirm: "Add", danger: false };
    case "remove_channel_sources":
      return { title: `Remove ${plural(list(inp.keys).length, "source")} from ${channel}?`, confirm: "Remove", danger: false };
    case "add_channel_items":
      return { title: `Add ${plural(list(inp.itemKeys).length, "item")} to ${channel}?`, confirm: "Add", danger: false };
    case "remove_channel_items":
      return { title: `Remove ${plural(list(inp.itemKeys).length, "item")} from ${channel}?`, confirm: "Remove", danger: false };
    case "update_channels":
      return { title: `Update ${plural(list(inp.ids).length, "channel")}?`, confirm: "Update channels", danger: false };
    case "renumber_channels":
      return { title: `Renumber ${plural(list(inp.mapping).length, "channel")}?`, confirm: "Renumber", danger: false };
    case "create_package":
      return { title: `Create the package ${quoted(str(inp.name), "")}?`.replace(" ?", "?"), confirm: "Create package", danger: false };
    case "update_package":
      return { title: `Update ${pkg}?`, confirm: "Update package", danger: false };
    case "delete_package":
      return { title: `Delete ${pkg}?`, confirm: "Delete package", danger: true };
    case "clear_ai_generated":
      return {
        title: inp.scope === "channels" ? "Delete every channel the assistant made?" : inp.scope === "packages" ? "Delete every package the assistant made?" : "Delete everything the assistant made?",
        confirm: "Delete",
        danger: true,
      };
    default:
      return null;
  }
}
