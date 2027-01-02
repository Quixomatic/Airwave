import { describe, expect, test } from "bun:test";

import { approvalWords, cardOf, fieldLabel, filterTree, type Lookups, TILE_CAP } from "./model";

const looks: Lookups = {
  channel: (id) =>
    id === "ch1"
      ? { id: "ch1", name: "Toon Time", number: 12, enabled: true, icon: "lucide:Tv", tint: "orange", aiGenerated: true, packageId: "p1", packageName: "Kids", packageIcon: null, packageTint: "green" }
      : undefined,
  package: (id) => (id === "p1" ? { id: "p1", name: "Kids", description: "For the little ones", icon: null, tint: "green", aiGenerated: false, channelCount: 3 } : id === "p2" ? { id: "p2", name: "Movies", description: null, icon: null, tint: null, aiGenerated: false, channelCount: 0 } : undefined),
};
const read = (tool: string, input: unknown, output: unknown) => cardOf(tool, { input, output, done: true }, looks);
const filter = { type: "group", combinator: "and", children: [{ type: "condition", field: "genre", op: "is", value: "Animation" }, { type: "condition", field: "show.contentRating", op: "isNot", value: "TV-MA" }] };

describe("media cards", () => {
  const show = { ratingKey: "1", title: "Bluey", durationMs: 0, episodes: 151, seasons: 3, guide: { title: "Bluey", type: "show", thumb: "/t/1" } };
  const movie = { ratingKey: "2", title: "Up", durationMs: 1, year: 2009, guide: { title: "Up", type: "movie", thumb: "/t/2", year: 2009 } };
  test("a filter preview: totals, the filter, poster tiles by the source's artwork", () => {
    const card = read("preview_filter", { mediaSourceId: "src", mediaTypes: ["show"], filter }, { totalItems: 152, showCount: 1, movieCount: 1, items: [show, movie] });
    expect(card).toMatchObject({ kind: "media", totalItems: 152, showCount: 1, movieCount: 1, more: 0, art: { sourceId: "src" } });
    if (card?.kind !== "media") throw new Error("expected media");
    expect(card.filter).toEqual(filter as never);
    expect(card.tiles).toEqual([
      { key: "1", title: "Bluey", detail: "3 seasons", thumb: "/t/1", badge: "151 eps", show: true },
      { key: "2", title: "Up", detail: "2009", thumb: "/t/2", badge: null, show: false },
    ]);
  });
  test("a verbose preview's episodes sit under their show", () => {
    const episode = { ratingKey: "9", title: "Magic Xylophone", durationMs: 1, guide: { title: "Magic Xylophone", type: "episode", showTitle: "Bluey", showThumb: "/t/1", thumb: "/t/9", season: 1, episode: 2 } };
    const card = read("preview_filter", { mediaSourceId: "src" }, { totalItems: 1, showCount: 1, movieCount: 0, items: [episode] });
    expect(card?.kind === "media" && card.tiles[0]).toEqual({ key: "9", title: "Bluey", detail: "S01E02 · Magic Xylophone", thumb: "/t/1", badge: null, show: true });
  });
  test("caps its tiles and counts the rest", () => {
    const items = Array.from({ length: TILE_CAP + 5 }, (_, i) => ({ ...movie, ratingKey: String(i) }));
    const card = read("search_titles", { mediaSourceId: "src", query: "up" }, { totalItems: items.length, showCount: 0, movieCount: items.length, items });
    expect(card).toMatchObject({ kind: "media", heading: "Titles matching “up”", more: 5 });
    expect(card?.kind === "media" && card.tiles.length).toBe(TILE_CAP);
    expect(read("search_titles", { mediaSourceId: "src", query: "nope" }, { totalItems: 0, showCount: 0, movieCount: 0, items: [] })).toBeNull();
  });
  test("a saved channel's preview is named and uses the channel's artwork", () => {
    expect(read("preview_channel", { id: "ch1" }, { totalItems: 0, showCount: 0, movieCount: 0, items: [] })).toMatchObject({ kind: "media", heading: "Toon Time", art: { channelId: "ch1" }, totalItems: 0 });
  });
  test("no card before the answer, or for an answer it can't read", () => {
    expect(cardOf("preview_filter", { input: { mediaSourceId: "src" }, done: false }, looks)).toBeNull();
    expect(read("preview_filter", {}, { error: "nope" })).toBeNull();
    expect(read("preview_filter", {}, "text")).toBeNull();
    expect(read("not_a_tool", {}, {})).toBeNull();
    expect(read("constructor", {}, {})).toBeNull();
  });
});

describe("channel cards", () => {
  test("list_channels", () => {
    const card = read("list_channels", {}, [{ id: "ch1", number: 12, name: "Toon Time", enabled: true, aiGenerated: true, package: { id: "p1", name: "Kids" }, mode: "filter" }, { id: "ch2", number: 13, name: "Picks", enabled: false, aiGenerated: false, package: null, mode: "manual" }]);
    expect(card).toEqual({
      kind: "channels",
      rows: [
        { id: "ch1", number: 12, name: "Toon Time", enabled: true, mode: "filter", packageName: "Kids", aiGenerated: true, icon: "lucide:Tv", tint: "orange" },
        { id: "ch2", number: 13, name: "Picks", enabled: false, mode: "manual", packageName: null, aiGenerated: false, icon: null, tint: null },
      ],
    });
  });
  test("get_channel of each mode", () => {
    const base = { id: "ch1", number: 12, name: "Toon Time", enabled: true, ordering: "IN_ORDER", sortField: "title", sortDir: "asc", icon: null, tint: "blue", description: "Cartoons", package: { id: "p1", name: "Kids" }, aiGenerated: false };
    const byFilter = read("get_channel", { id: "ch1" }, { ...base, mode: "filter", mediaTypes: ["show"], filter });
    expect(byFilter).toMatchObject({ kind: "channel", id: "ch1", name: "Toon Time", number: 12, mode: "filter", tint: "blue", icon: "lucide:Tv", packageTint: "green", description: "Cartoons", outcome: null });
    if (byFilter?.kind !== "channel") throw new Error("expected channel");
    expect(byFilter.facts).toEqual([{ label: "Package", value: "Kids" }, { label: "Content", value: "TV shows" }, { label: "Plays", value: "In order" }, { label: "Sorted by", value: "Title" }]);
    expect(byFilter.filter).toEqual(filter as never);

    const byMembership = read("get_channel", { id: "ch1" }, { ...base, mode: "membership", sources: [{ type: "collection", key: "77", title: "Pixar" }] });
    expect(byMembership).toMatchObject({ mode: "membership", sources: [{ type: "collection", key: "77", title: "Pixar" }] });

    const byHand = read("get_channel", { id: "ch1" }, { ...base, mode: "manual", manualItemCount: 40, manualSample: [{ ratingKey: "9", title: "Magic Xylophone", type: "episode", showTitle: "Bluey", season: 1, episode: 2, thumb: "/t/9", available: true }] });
    expect(byHand).toMatchObject({ mode: "manual", itemCount: 40, art: { channelId: "ch1" }, items: [{ key: "9", title: "Magic Xylophone", detail: "Bluey · S01E02", thumb: "/t/9", available: true }] });
  });
  test("create_channel: proposed from its input, then with its number and id", () => {
    const input = { name: "Toon Time", mediaSourceId: "src", mediaTypes: ["show", "movie"], filter, packageId: "p1", tint: "orange" };
    const proposed = cardOf("create_channel", { input, done: false }, looks);
    expect(proposed).toMatchObject({ kind: "channel", id: null, name: "Toon Time", number: null, mode: "filter", outcome: "create", tint: "orange", packageTint: "green" });
    if (proposed?.kind !== "channel") throw new Error("expected channel");
    expect(proposed.facts).toEqual([{ label: "Package", value: "Kids" }, { label: "Content", value: "TV shows, Movies" }, { label: "Plays", value: "Shuffle" }]);
    expect(read("create_channel", input, { id: "new", number: 31 })).toMatchObject({ id: "new", number: 31, outcome: "create" });
    expect(cardOf("create_channel", { input: { ...input, manualItemKeys: ["1", "2"] }, done: false }, looks)).toMatchObject({ mode: "manual", itemCount: 2, filter: null });
    expect(cardOf("create_channel", { input: { ...input, sources: [{ type: "playlist", key: "5", title: "Faves" }] }, done: false }, looks)).toMatchObject({ mode: "membership", filter: null, sources: [{ type: "playlist", key: "5", title: "Faves" }] });
  });
  const propose = (tool: string, input: unknown) => cardOf(tool, { input, done: false }, looks);
  test("update_channel: what changes, against what was known", () => {
    const card = propose("update_channel", { id: "ch1", name: "Toons", number: 12, enabled: false, packageId: "p2", tint: "red" });
    expect(card).toMatchObject({ kind: "channel", id: "ch1", name: "Toon Time", outcome: "update", tint: "red" });
    expect(card?.kind === "channel" && card.changes).toEqual([
      { label: "Name", from: "Toon Time", to: "Toons" },
      { label: "Number", from: null, to: "12" },
      { label: "Enabled", from: "Yes", to: "No" },
      { label: "Package", from: "Kids", to: "Movies" },
      { label: "Color", from: null, to: "red" },
    ]);
    expect(propose("update_channel", { id: "ch1", packageId: null })).toMatchObject({ changes: [{ label: "Package", from: "Kids", to: "None" }] });
    expect(read("update_channel", { id: "gone", filter }, { id: "gone" })).toMatchObject({ name: null, changes: [], filter });
    expect(propose("update_channel", { id: "ch1", sortDir: "desc" })).toMatchObject({ changes: [{ label: "Sort direction", from: null, to: "Descending" }] });
    expect(propose("update_channel", { id: "ch1", sortField: "year", sortDir: "desc" })).toMatchObject({ changes: [{ label: "Sorted by", from: null, to: "Year, descending" }] });
  });
  test("a finished write shows no before-values: the lookups already hold what came after", () => {
    expect(read("update_channel", { id: "ch1", name: "Toons", enabled: false }, { id: "ch1" })).toMatchObject({ name: "Toons", changes: [{ label: "Name", from: null, to: "Toons" }, { label: "Enabled", from: null, to: "No" }] });
    expect(read("update_package", { id: "p1", name: "Children" }, { id: "p1" })).toMatchObject({ name: "Children", changes: [{ label: "Name", from: null, to: "Children" }] });
    expect(read("renumber_channels", { mapping: [{ channelId: "ch1", number: 5 }] }, { updated: 1 })).toMatchObject({ changes: [{ label: "Toon Time", from: null, to: "5" }] });
  });
  test("delete_channel keeps the name it knew", () => {
    expect(read("delete_channel", { id: "ch1" }, { id: "ch1", deleted: true })).toMatchObject({ kind: "channel", name: "Toon Time", outcome: "delete" });
  });
  test("member edits", () => {
    expect(read("add_channel_items", { id: "ch1", itemKeys: ["1", "2"] }, { id: "ch1", count: 42 })).toMatchObject({ kind: "channel", mode: "manual", facts: [{ label: "Adding", value: "2 items" }, { label: "Items now", value: "42" }] });
    expect(cardOf("remove_channel_sources", { input: { id: "ch1", keys: ["5"] }, done: false }, looks)).toMatchObject({ mode: "membership", facts: [{ label: "Removing", value: "1 source" }] });
    expect(read("add_channel_sources", { id: "ch1", sources: [{ type: "playlist", key: "5" }] }, { id: "ch1", sources: [{ type: "playlist", key: "5", title: "Faves" }] })).toMatchObject({ sources: [{ type: "playlist", key: "5", title: "Faves" }] });
  });
  test("bulk writes", () => {
    expect(read("update_channels", { ids: ["ch1", "ch1", "x"], packageId: "p2" }, { updated: 1 })).toMatchObject({ title: "1 channel" });
    const twice = propose("update_channels", { ids: ["ch1", "ch1", "x"], packageId: "p2" });
    expect(twice).toMatchObject({ title: "2 channels" });
    expect(twice?.kind === "result" && twice.rows.map((row) => row.id)).toEqual(["ch1", "x"]);
    expect(read("update_channels", { ids: ["ch1", "x"], packageId: "p2", enabled: true }, { updated: 2 })).toMatchObject({ kind: "result", title: "2 channels", changes: [{ label: "Package", from: null, to: "Movies" }, { label: "Enabled", from: null, to: "Yes" }], rows: [{ id: "ch1", name: "Toon Time" }, { id: "x", name: "Channel" }] });
    expect(propose("renumber_channels", { mapping: [{ channelId: "ch1", number: 5 }] })).toMatchObject({ kind: "result", changes: [{ label: "Toon Time", from: "12", to: "5" }] });
    expect(read("clear_ai_generated", { scope: "both" }, { channelsDeleted: 4, packagesDeleted: 1, packagesKept: [{ id: "p", name: "Mine", manualChannels: 2 }] })).toMatchObject({ kind: "result", tone: "danger", facts: [{ label: "Channels deleted", value: "4" }, { label: "Packages deleted", value: "1" }, { label: "Packages kept", value: "Mine" }] });
  });
});

describe("packages and the library", () => {
  test("packages", () => {
    expect(read("list_packages", {}, [{ id: "p1", name: "Kids", description: null, aiGenerated: true, channelCount: 3 }])).toEqual({ kind: "packages", rows: [{ id: "p1", name: "Kids", description: null, channelCount: 3, aiGenerated: true }] });
    expect(read("get_package", { id: "p1" }, { id: "p1", name: "Kids", description: "d", icon: null, tint: "green", aiGenerated: false, channels: [{ id: "ch1", number: 12, name: "Toon Time", enabled: true }] })).toMatchObject({ kind: "package", name: "Kids", channelCount: 1, channels: [{ id: "ch1", packageName: "Kids" }] });
    expect(cardOf("create_package", { input: { name: "Classics", tint: "amber" }, done: false }, looks)).toMatchObject({ kind: "package", name: "Classics", tint: "amber", outcome: "create" });
    expect(cardOf("update_package", { input: { id: "p1", name: "Children" }, done: false }, looks)).toMatchObject({ name: "Kids", outcome: "update", changes: [{ label: "Name", from: "Kids", to: "Children" }] });
    expect(cardOf("delete_package", { input: { id: "p1" }, done: false }, looks)).toMatchObject({ name: "Kids", outcome: "delete", channelCount: 3 });
  });
  test("sources, counts, values, playlists, episodes, items", () => {
    expect(read("list_media_sources", {}, [{ id: "src", name: "NAS", libraries: [{ name: "Movies", type: "movie" }], itemCounts: { movie: 10, show: 2, episode: 40 } }])).toEqual({ kind: "library", sources: [{ id: "src", name: "NAS", libraries: [{ name: "Movies", type: "movie" }], counts: { movies: 10, shows: 2, episodes: 40 } }] });
    expect(read("library_overview", { mediaSourceId: "src" }, { movies: 10, shows: 2, episodes: 40, note: "…" })).toMatchObject({ kind: "library", sources: [{ name: null, counts: { movies: 10, shows: 2, episodes: 40 } }] });
    expect(read("discover_field_values", {}, { field: "genre", values: ["Action", "Comedy"] })).toEqual({ kind: "values", field: "genre", values: ["Action", "Comedy"], more: 0 });
    expect(read("discover_field_values", {}, { field: "title", values: [], note: "no values" })).toBeNull();
    expect(read("list_playlists", {}, [{ key: "5", title: "Faves", itemCount: 9, smart: true }])).toEqual({ kind: "collections", of: "playlists", rows: [{ key: "5", title: "Faves", count: 9, smart: true, library: null }] });
    expect(read("list_collections", {}, [{ key: "7", title: "Pixar", childCount: 20, smart: false, library: "Movies", libraryType: "movie" }])).toMatchObject({ of: "collections", rows: [{ count: 20, library: "Movies" }] });
    expect(read("show_episodes", {}, [{ season: 1, episodes: [{ ratingKey: "9", title: "Pilot", episode: 1 }] }])).toEqual({ kind: "episodes", seasons: [{ season: 1, episodes: [{ key: "9", title: "Pilot", episode: 1 }] }] });
    expect(read("show_episodes", {}, [])).toBeNull();
    expect(read("list_channel_items", { id: "ch1" }, { count: 1, items: [{ ratingKey: "2", title: "Up", type: "movie" }] })).toEqual({ kind: "items", count: 1, rows: [{ key: "2", title: "Up", detail: "Movie", thumb: null, available: true }], more: 0, art: { channelId: "ch1" } });
  });
});

describe("filters and words", () => {
  test("reads a tree, drops what it can't", () => {
    expect(filterTree({ type: "group", combinator: "or", children: [{ type: "condition", field: "year", op: "gte", value: 1990 }, { nonsense: true }] })).toEqual({ type: "group", combinator: "or", children: [{ type: "condition", field: "year", op: "gte", value: "1990" }] });
    expect(filterTree({ type: "group", combinator: "and", children: [] })).toBeNull();
    expect(filterTree(null)).toBeNull();
  });
  test("field labels", () => {
    expect(fieldLabel("contentRating")).toBe("Content rating");
    expect(fieldLabel("show.genre")).toBe("Genre");
    expect(fieldLabel("dovi")).toBe("Dolby Vision");
  });
  test("approval words name what they are about", () => {
    expect(approvalWords("create_channel", { name: "Toon Time" }, looks)).toEqual({ title: "Create the channel “Toon Time”?", confirm: "Create channel", danger: false });
    expect(approvalWords("delete_channel", { id: "ch1" }, looks)).toEqual({ title: "Delete “Toon Time”?", confirm: "Delete channel", danger: true });
    expect(approvalWords("delete_channel", { id: "nope" }, looks)?.title).toBe("Delete this channel?");
    expect(approvalWords("add_channel_items", { id: "ch1", itemKeys: ["1"] }, looks)?.title).toBe("Add 1 item to “Toon Time”?");
    expect(approvalWords("clear_ai_generated", { scope: "both" }, looks)).toMatchObject({ title: "Delete everything the assistant made?", danger: true });
    expect(approvalWords("clear_ai_generated", { scope: "channels" }, looks)?.title).toBe("Delete every channel the assistant made?");
    expect(approvalWords("clear_ai_generated", { scope: "packages" }, looks)?.title).toBe("Delete every package the assistant made?");
    expect(approvalWords("brand_new_tool", {}, looks)).toBeNull();
  });
});
