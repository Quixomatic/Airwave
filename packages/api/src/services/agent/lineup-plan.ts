/**
 * The lineup planner (§7.3a §4.2) — turns a {@link LibraryProfile} into a full proposed
 * lineup: themed packages, each holding channel concepts.
 *
 * This is the step that justifies the whole arc. The static generator evaluates 184
 * hardcoded presets, so it can only ever build channels somebody anticipated. This
 * looks at what's ACTUALLY on the server and proposes channels for it — the
 * "Saturday Morning 1997" or "Toddler Wind-Down" that no preset author would have
 * guessed this particular library could fill.
 *
 * It builds the REAL Plex filters too. It already holds the library's full tag vocabulary,
 * so having it author the filter collapses each per-channel worker from an exploratory
 * 16-step loop into verify-and-commit. That matters enormously: a worker's preview results
 * are re-sent on every step of its loop, so exploration was costing ~117k tokens per channel.
 * The worker still owns verification — a filter that matches nothing or the wrong thing is
 * adjusted or abandoned there, so a bad proposal never becomes a broken channel.
 *
 * Channel NUMBERS are assigned here rather than by the builders: `Channel.number` is
 * `@unique` and Phase 4 fans out ~5-10 concurrent creates, so letting each agent pick
 * would race. Assigning at plan time also makes a resumed run idempotent.
 */
import type { PrismaClient } from "@airwave/db";
import { generateObject, jsonSchema, zodSchema } from "ai";
import { z } from "zod";

import { ACCENT_KEYS, channelAccentAt } from "../accents";
import { normalizeCallsign } from "../generator/callsign";
import { fieldMeta, OPS_FOR_KIND } from "../plex/filter-fields";
import { getConnectionForRole, getModel } from "./config";
import { recordTrace, startTrace, updateTrace, type TraceContext } from "./lineup-trace";


/**
 * The appearance vocabulary the model may choose from. Accents are a CLOSED set (the
 * 16-swatch palette — anything else is coerced to a fallback by `toAccentKey`, so an
 * invented colour silently degrades). Icons are open-ended by necessity — both sets have
 * thousands of names — so the schema documents the format and the prompt gives worked
 * examples; a bad icon name renders as a blank tile rather than breaking anything.
 */
const accentSchema = z.enum(ACCENT_KEYS);

/**
 * The predicate tree the planner emits — capped at ONE level of grouping and deliberately
 * NOT recursive.
 *
 * Two reasons it can't be the recursive `z.lazy()` shape the builder's tool input uses:
 *  1. **Structured outputs reject recursive schemas.** `generateObject` fails the request
 *     outright with "Circular reference detected in schema definitions: __schema0 ->
 *     __schema0" — before inference, so it's a hard error rather than a quality problem.
 *  2. It matches the product anyway: the admin filter-builder caps grouping at one level to
 *     mirror Plex's real UI (top-level all/any holding conditions and groups; a group holds
 *     only conditions). The resolver handles arbitrary depth, but nothing else authors it.
 */
const conditionSchema = z.object({
  type: z.literal("condition"),
  field: z.string().describe("A filterable field, e.g. genre / studio / title / year / decade / contentRating / audienceRating / duration."),
  op: z.string().describe("e.g. is / isNot / contains / notContains / equals / notEquals / gte / lte. On text fields, contains=substring and equals=exact."),
  value: z.string(),
});

/**
 * A group one level down: conditions only, no further nesting.
 *
 * NOTE THE FIELD NAME: groups combine with **`combinator`**, conditions compare with `op`.
 * The resolver switches on `node.combinator` and falls through to AND (intersect) when it's
 * missing — so emitting `op` on a group doesn't error, it silently turns every OR into an
 * AND. That shipped once and made `(Action OR Adventure)` resolve to films tagged BOTH.
 */
const innerGroupSchema = z.object({
  type: z.literal("group"),
  combinator: z.enum(["and", "or"]),
  children: z.array(conditionSchema).min(1),
});

/** The top level: a single condition, or a group of conditions and one-level groups. */
const filterNodeSchema = z.union([
  conditionSchema,
  z.object({
    type: z.literal("group"),
    combinator: z.enum(["and", "or"]),
    children: z.array(z.union([conditionSchema, innerGroupSchema])).min(1),
  }),
]);
const iconDescription =
  'Icon as "lucide:Name" or "phosphor:Name", PascalCase, from the lucide or phosphor icon sets. ' +
  'e.g. "lucide:Tv", "lucide:Rocket", "lucide:Ghost", "lucide:Swords", "lucide:Baby", ' +
  '"phosphor:Television", "phosphor:FilmSlate", "phosphor:PopcornBox".';

/** AI channels live at 1001+, leaving 1-999 to presets/manual channels. */
export const AI_NUMBER_BASE = 1000;
/** Each package gets its own hundred-block: 1001-1099, 1101-1199, … */
export const PACKAGE_BLOCK_SIZE = 100;

const plannedChannelSchema = z.object({
  key: z
    .string()
    .describe("Stable kebab-case slug, unique across the whole lineup. e.g. 'saturday-morning-1997'"),
  name: z.string().describe("Short on-screen channel name. e.g. 'Saturday Morning '97'"),
  description: z.string().describe("One sentence a viewer would read in the guide."),
  theme: z
    .string()
    .describe(
      "Plain-language description of EXACTLY what belongs on this channel, written for the agent that will build the Plex filter. Name concrete shows/movies/genres/studios/years from the library where you can — this is the grounding it works from.",
    ),
  targetPoolSize: z
    .number()
    .int()
    .describe("Roughly how many items you expect to match. Used to sanity-check the built filter."),
  // NULLABLE, not optional: OpenAI's strict structured outputs require every property to be listed in
  // `required` — an `.optional()` field is dropped from `required` and rejected ("missing 'sortField'").
  // `.nullable()` keeps the key required but lets the model return null, which the create path already
  // treats as "unset" (`?? "title"` / `?? "asc"`). Anthropic is unaffected (behaviour-identical).
  sortField: z.string().nullable().describe("Plex sort field, e.g. 'title', 'year', 'originallyAvailableAt'. null = default."),
  sortDir: z.enum(["asc", "desc"]).nullable(),
  ordering: z
    .enum(["SHUFFLE", "IN_ORDER", "BY_AIR_DATE"])
    .describe("SHUFFLE for most channels; IN_ORDER/BY_AIR_DATE for a channel meant to be watched in sequence."),
  callsign: z
    .string()
    .max(6)
    .nullable()
    .describe("Short broadcast-style callsign, uppercase, <=6 chars. e.g. 'TOONS', 'BOND', 'KAIJU'. null = none."),
  icon: z.string().describe(iconDescription),
  mediaTypes: z
    .array(z.enum(["movie", "show"]))
    .min(1)
    .describe("Which libraries this channel draws from."),
  filter: filterNodeSchema.describe(
    "The actual Plex filter for this channel, built from the FILTER VOCABULARY you were given. This is the real thing — the builder verifies it against the library and only adjusts if the result doesn't match. Use ONLY field values that appear in the vocabulary.",
  ),
  // NO channel accent here on purpose — see `channelAccentAt` in assignNumbers below.
});

const plannedPackageSchema = z.object({
  key: z.string().describe("Stable kebab-case slug for the package."),
  existingKey: z
    .string()
    .nullable()
    .describe(
      "Set this to the `key` of an EXISTING package to file these channels into it instead of creating a new one. null = create a new package. When set, the existing package keeps its own name/description/icon/accent — the ones you give here are ignored.",
    ),
  name: z.string().describe("Short package name shown in the guide sidebar."),
  description: z.string(),
  icon: z.string().describe(iconDescription),
  accent: accentSchema.describe("Accent colour key for the package as a whole."),
  channels: z.array(plannedChannelSchema).min(1),
});

const planSchema = z.object({
  packages: z.array(plannedPackageSchema).min(1),
});

/**
 * What the model call itself validates: only the lineup's outer shape (#81).
 *
 * Validating the full {@link planSchema} inside `generateObject` made ONE bad field anywhere — say an
 * eight-letter callsign, since structured outputs don't enforce `maxLength` — reject a 60k-char plan
 * outright, as `AI_NoObjectGeneratedError`. So the model still SEES the full strict schema (the JSON
 * Schema below is derived from `planSchema`, byte-identical to what passing it directly sent), but the
 * call only checks the envelope; every package and channel is then validated on its own by
 * {@link validatePlanItems}, which repairs what it can and drops only what it can't.
 */
const planEnvelopeSchema = z.object({ packages: z.array(z.unknown()) });
type PlanEnvelope = z.infer<typeof planEnvelopeSchema>;

const planModelSchema = jsonSchema<PlanEnvelope>(() => zodSchema(planSchema).jsonSchema, {
  validate: (value) => {
    const parsed = planEnvelopeSchema.safeParse(value);
    return parsed.success ? { success: true, value: parsed.data } : { success: false, error: parsed.error };
  },
});

/** A package's own fields, strict, with its channels left for per-channel validation. */
const packageHeaderSchema = plannedPackageSchema.omit({ channels: true }).extend({ channels: z.array(z.unknown()) });

type ValidPlanPackage = z.infer<typeof planSchema>["packages"][number];

/** `["packages", 2, "channels", 5, "callsign"]` → `packages[2].channels[5].callsign`. */
function formatIssuePath(path: readonly PropertyKey[]): string {
  return path
    .map((key, i) => (typeof key === "number" ? `[${key}]` : `${i ? "." : ""}${String(key)}`))
    .join("");
}

type IssueLike = { path: readonly PropertyKey[]; message: string; code?: string; errors?: readonly (readonly IssueLike[])[] };

/**
 * Expand a union failure into the issues of its closest branch (the one with the fewest issues), so a
 * filter group missing one condition's `value` reports `filter.children[0].value` rather than a bare
 * "Invalid input" on `filter`. Branch issue paths are relative to the union, so they're re-rooted here.
 */
function flattenIssues(issues: readonly IssueLike[], basePath: readonly PropertyKey[]): { path: PropertyKey[]; message: string }[] {
  return issues.flatMap((issue) => {
    const path = [...basePath, ...issue.path];
    const branches = issue.code === "invalid_union" ? (issue.errors ?? []).filter((b) => b.length) : [];
    if (!branches.length) return [{ path, message: issue.message }];
    const closest = branches.reduce((best, branch) => (branch.length < best.length ? branch : best));
    return flattenIssues(closest, path);
  });
}

/** One `path: message` line per Zod issue, each with its FULL path from the lineup root. Never truncated. */
export function formatZodIssues(issues: readonly IssueLike[], basePath: readonly PropertyKey[] = []): string[] {
  return flattenIssues(issues, basePath).map((issue) => `${formatIssuePath(issue.path) || "(root)"}: ${issue.message}`);
}

/** The Zod issues buried in an AI SDK error's cause chain (`NoObjectGenerated` → `TypeValidation` → `ZodError`). */
function findZodIssues(err: unknown): IssueLike[] | undefined {
  let current = err as { issues?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 5; depth++) {
    if (Array.isArray(current.issues)) return current.issues as IssueLike[];
    current = current.cause as typeof current;
  }
  return undefined;
}

/** Longest model-generated name a log line or report carries. */
const MAX_LOGGED_NAME = 120;

/**
 * A model-generated name made safe to put in a log line: JSON-quoted (so a newline or control character is
 * escaped and can't forge a fake log line) and capped in length.
 */
export function logSafeName(name: unknown): string {
  if (typeof name !== "string") return "(unnamed)";
  const capped = name.length > MAX_LOGGED_NAME ? `${name.slice(0, MAX_LOGGED_NAME)}…` : name;
  return JSON.stringify(capped);
}

function itemLabel(raw: unknown): string {
  return logSafeName((raw as { name?: unknown } | null)?.name);
}

/** A plain-text name for the run report: control characters (incl. newlines) collapsed to spaces, capped. */
function reportName(raw: unknown): string | null {
  const name = (raw as { name?: unknown } | null)?.name;
  if (typeof name !== "string") return null;
  const flat = name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return flat.length > MAX_LOGGED_NAME ? `${flat.slice(0, MAX_LOGGED_NAME)}…` : flat;
}

/**
 * Repair the fields that are trivially fixable without changing what a channel means. Today that is the
 * callsign: everything downstream normalizes it to the 6-char A-Z0-9 format anyway (`normalizeCallsign` in
 * the channel create path), so an over-long or malformed one is normalized here, and one that can't be
 * salvaged becomes null ("none"). The 6-char limit itself is NOT loosened — it's the contract consumers
 * rely on. Returns null when there's nothing this can repair.
 */
function repairChannel(raw: unknown, issues: readonly { path: readonly PropertyKey[] }[]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!issues.some((issue) => issue.path[0] === "callsign")) return null;
  const original = (raw as { callsign?: unknown }).callsign;
  const callsign = typeof original === "string" ? normalizeCallsign(original) || null : null;
  return { value: { ...(raw as Record<string, unknown>), callsign }, note: callsignNote(callsign) };
}

/** The repair note carries only the bounded (<=6 char) result, never the model's original value. */
function callsignNote(callsign: string | null): string {
  return callsign ? `callsign normalized to "${callsign}"` : "callsign cleared";
}

export type PlanValidationResult = {
  packages: ValidPlanPackage[];
  /** Channels the model emitted, valid or not. */
  channelsIn: number;
  repairedChannels: number;
  droppedChannels: number;
  droppedPackages: number;
  /** Every repaired or dropped item, for the run report the admin sees. */
  items: PlanValidationItem[];
};

/** One repaired or dropped item, as shown in the run report. */
export type PlanValidationItem = {
  action: "repaired" | "dropped";
  kind: "channel" | "package";
  /** e.g. `packages[2].channels[5]` — the item's position in the model's output. */
  path: string;
  name: string | null;
  /** What was done, for a repair (e.g. `callsign normalized to "KAIJUT"`) or a package-level drop. */
  note?: string;
  /** Each Zod issue as `full.path: message`. */
  issues: string[];
};

/** What the planner's validation did, carried on the draft into the plan trace and the run report. */
export type PlanValidationSummary = {
  channelsIn: number;
  channelsKept: number;
  repairedChannels: number;
  droppedChannels: number;
  droppedPackages: number;
  items: PlanValidationItem[];
};


/**
 * Validate the planner's raw lineup one package and one channel at a time (#81), so a single invalid item
 * costs only itself instead of the whole lineup. Each channel is checked against the strict
 * {@link plannedChannelSchema}; a failure is repaired where that's trivial (see {@link repairChannel}) and
 * otherwise dropped. A package whose own fields are invalid is dropped with its channels, as is a package
 * left with no valid channels. Every repair and drop is logged with the item's index and name and each Zod
 * issue's full path and message, one issue per line.
 */
export function validatePlanItems(raw: PlanEnvelope, log: (line: string) => void = console.warn): PlanValidationResult {
  const packages: ValidPlanPackage[] = [];
  let channelsIn = 0;
  let repairedChannels = 0;
  let droppedChannels = 0;
  let droppedPackages = 0;
  const items: PlanValidationItem[] = [];

  const logIssues = (lines: string[]) => {
    for (const line of lines) log(`[plan]   ${line}`);
  };

  raw.packages.forEach((rawPkg, i) => {
    const pkgPath = ["packages", i] as const;
    const pkgLabel = `${formatIssuePath(pkgPath)} ${itemLabel(rawPkg)}`;
    const header = packageHeaderSchema.safeParse(rawPkg);
    if (!header.success) {
      const rawChannels = (rawPkg as { channels?: unknown } | null)?.channels;
      const lost = Array.isArray(rawChannels) ? rawChannels.length : 0;
      channelsIn += lost;
      droppedChannels += lost;
      droppedPackages++;
      const issues = formatZodIssues(header.error.issues, pkgPath);
      log(`[plan] dropped package ${pkgLabel} with its ${lost} channel(s):`);
      logIssues(issues);
      items.push({
        action: "dropped",
        kind: "package",
        path: formatIssuePath(pkgPath),
        name: reportName(rawPkg),
        note: `package fields invalid; its ${lost} channel(s) dropped with it`,
        issues,
      });
      return;
    }

    const channels: ValidPlanPackage["channels"] = [];
    header.data.channels.forEach((rawChannel, j) => {
      channelsIn++;
      const channelPath = [...pkgPath, "channels", j] as const;
      const where = `${formatIssuePath(channelPath)} ${itemLabel(rawChannel)}`;
      const first = plannedChannelSchema.safeParse(rawChannel);
      if (first.success) {
        // Within the length limit but still malformed (lowercase, punctuation, nothing usable): normalize it
        // to the same format an over-long one is repaired to, rather than passing it through.
        const original = first.data.callsign;
        const callsign = original === null ? null : normalizeCallsign(original) || null;
        if (callsign !== original) {
          repairedChannels++;
          log(`[plan] repaired channel ${where} (${callsignNote(callsign)})`);
          items.push({
            action: "repaired",
            kind: "channel",
            path: formatIssuePath(channelPath),
            name: reportName(rawChannel),
            note: callsignNote(callsign),
            issues: [`${formatIssuePath([...channelPath, "callsign"])}: not in the A-Z0-9 callsign format`],
          });
        }
        channels.push({ ...first.data, callsign });
        return;
      }
      const repair = repairChannel(rawChannel, first.error.issues);
      const second = repair ? plannedChannelSchema.safeParse(repair.value) : undefined;
      if (repair && second?.success) {
        repairedChannels++;
        const issues = formatZodIssues(first.error.issues, channelPath);
        log(`[plan] repaired channel ${where} (${repair.note}):`);
        logIssues(issues);
        items.push({
          action: "repaired",
          kind: "channel",
          path: formatIssuePath(channelPath),
          name: reportName(rawChannel),
          note: repair.note,
          issues,
        });
        channels.push(second.data);
        return;
      }
      droppedChannels++;
      const issues = formatZodIssues(first.error.issues, channelPath);
      log(`[plan] dropped channel ${where}:`);
      logIssues(issues);
      items.push({ action: "dropped", kind: "channel", path: formatIssuePath(channelPath), name: reportName(rawChannel), issues });
    });

    if (!channels.length) {
      droppedPackages++;
      log(`[plan] dropped package ${pkgLabel}: none of its channels passed validation`);
      items.push({
        action: "dropped",
        kind: "package",
        path: formatIssuePath(pkgPath),
        name: reportName(rawPkg),
        note: "none of its channels passed validation",
        issues: [],
      });
      return;
    }
    packages.push({ ...header.data, channels });
  });

  if (repairedChannels || droppedChannels || droppedPackages) {
    const kept = packages.reduce((n, pkg) => n + pkg.channels.length, 0);
    log(
      `[plan] validation kept ${kept}/${channelsIn} channel(s) in ${packages.length} package(s): ` +
        `repaired ${repairedChannels}, dropped ${droppedChannels} channel(s) and ${droppedPackages} package(s)`,
    );
  }
  return { packages, channelsIn, repairedChannels, droppedChannels, droppedPackages, items };
}

/**
 * A channel as the model emits it — no number yet.
 *
 * Numbering used to happen here, at plan time. It can't any more: a number now depends on
 * which hundred-block its package owns, and for a REUSED package that's only knowable by
 * reading the database *after* the previous AI lineup has been wiped. Assigning before the
 * wipe would allocate against numbers that are about to be freed.
 */
export type PlannedChannelDraft = z.infer<typeof plannedChannelSchema>;

export type PlannedChannel = PlannedChannelDraft & {
  number: number;
  /** From the palette variance cycle, not the model — see `assignChannelNumbers`. */
  accent: string;
};

export type PlannedPackageDraft = Omit<z.infer<typeof plannedPackageSchema>, "channels"> & {
  channels: PlannedChannelDraft[];
};
export type PlannedPackage = Omit<z.infer<typeof plannedPackageSchema>, "channels"> & {
  numberBase: number;
  channels: PlannedChannel[];
};

/** What the planner returns: the full lineup, not yet numbered. */
export type LineupPlanDraft = {
  packages: PlannedPackageDraft[];
  /** What validation repaired or dropped (#81). Absent on drafts from runs that predate it. */
  validation?: PlanValidationSummary;
};
/** The same lineup after {@link assignChannelNumbers} has resolved every number. */
export type LineupPlan = { packages: PlannedPackage[] };

/** One existing package, offered to the planner as a possible home for new channels. */
export type ExistingPackage = {
  key: string;
  name: string;
  description: string | null;
  /** "ai" | "preset" | "manual" — provenance matters: an AI package is about to be wiped. */
  origin: "ai" | "preset" | "manual";
  channelCount: number;
};

const SYSTEM = `You are a television programmer building a personal live-TV lineup out of someone's own media library.

Your job is to propose a lineup of CHANNELS grouped into PACKAGES, based on a statistical profile of what is actually in their library.

WHAT MAKES A GOOD LINEUP:
- **Be ambitious and imaginative.** The obvious channels (one per genre) are the boring ones. The interesting channels are cross-cutting concepts that only make sense for THIS library: a nostalgic block built from the specific cartoons they own, a director or franchise marathon, a "comfort watch" channel, a late-night block, a channel for a specific mood or time of day.
- **Ground every idea in the profile.** Only propose a channel you can see the material for. If you name a franchise, era, studio or show, it must appear in the profile. Never invent content.
- **Vary the shape.** Mix broad always-on channels (big episode counts, high rewatch) with narrow specialty channels. Mix movies and TV. Mix eras.
- **Respect the audience signal.** The profile tells you who watches: a big preschool/kids presence means real kids channels; a big anime presence means anime channels; heavy prestige TV means a drama block.
- **Channels can be turned off later**, so favour interesting ideas over safe ones. A channel that turns out thin is cheap; a boring lineup is not.

CONSTRAINTS:
- Genre/studio names in the profile are Plex's OWN tag vocabulary, warts and all. It mixes movie-style and TV-style tags ("Science Fiction" vs "Sci-Fi & Fantasy", "Action/Adventure"), and things like anime are often tagged only "Animation". Work with the tags as they actually are.
- A show's episode count tells you how much runtime it can sustain. A channel built on one 20-episode show will repeat constantly; one built on 500+ episodes can run forever.
- Write BOTH: \`theme\` describes the intent in plain language (it becomes the brief for the agent that verifies your work), and \`filter\` is the real Plex filter you author for it. They are not alternatives — a channel needs both.
- Give every channel and package a unique kebab-case \`key\`.

BUILDING THE FILTER — this is what the whole job is judged on.

A bare single-genre filter is a FAILURE. \`genre = Animation\` is not a channel, it's the entire animation library — 8,000 items with nothing in common but a tag. Anyone can write that; it's what the old rule-based generator already did. Your value is expressing an idea that a simple rule cannot.

THE SHAPE THAT WORKS — a general predicate, then curated exceptions:

  (contentRating = "TV-Y" AND genre = "Children"
     AND title notContains "Zoboomafoo"
     AND title notContains "DuckTales")
  OR title contains "Blue's Clues & You"

Read what that does: a rule broad enough to catch the right material, MINUS the specific things that match the rule but break the mood, PLUS the specific thing the rule misses. That is a curated channel. Aim for this.

RULES:
- **Tag values must come from the FILTER VOCABULARY** — for a tag field (genre, studio, network, contentRating, collection, country, resolution, label) a value that isn't listed matches nothing. This constrains VALUES, not which FIELDS you may use: numeric, date and boolean fields have no value list and are filtered by range or true/false.
- **Combine at least two dimensions.** Genre alone is almost never enough. Pair it with contentRating, year, studio, audienceRating, or collection to express the actual idea.
- **Use exclusions.** \`title\` + \`notContains\` removes the handful of items that technically match but don't belong. A channel with no exclusions usually hasn't been thought about.
- **Reach for the sharpest field available.** A \`studio\` ("Marvel Studios") or a specific set of titles beats a broad genre outright.
- **\`collection\` is a LAST RESORT.** This library's collections were assembled years ago and have not been maintained, so they are stale and incomplete — a collection that sounds perfect for a channel is probably missing most of what should be in it. Prefer studio, title sets, or the numeric fields. Only use a collection when nothing else can express the idea, and never build a channel's whole identity on one.
- **The BIGGEST SHOWS list is raw material.** For nostalgia, daypart, or mood channels, naming a handful of specific shows (title contains, OR'd) is often the only way to express the idea.
- Group syntax: \`{type:"group", combinator:"and"|"or", children:[…]}\`. Conditions use \`op\` (is / isNot / contains / notContains / equals / notEquals / beginsWith / endsWith / gte / lte; on text fields contains=substring, equals=exact); groups use \`combinator\`. One level of nesting is allowed inside a top-level group.
- **\`label\` values are HAND-APPLIED by the library's owner** — they are the most reliable signal you have. If shows are labelled "Anime", that label defines what the owner considers anime; use it directly and never second-guess it.
- **The NUMERIC fields are where the best channels come from.** Tag intersection alone gives you genre blocks anyone could write. \`audienceRating\`, \`criticRating\`, \`duration\`, \`decade\`, \`year\`, \`addedWithin\`, \`unwatched\`, \`hdr\` and \`userRating\` are what turn a genre into a channel with a point of view. Use the NUMERIC SPREADS above to pick thresholds that actually divide this library.
- **Prefer a WINDOW to a floor.** \`audienceRating gte 7\` selects a third of the library and overlaps everything else. A window — \`gte 7\` AND \`lte 8\` — carves out a distinct, nameable channel ("the good-not-great pile"). Deliberately going LOW is also a channel: an unrated or sub-median block is where the schlock lives, and that is the entire point of some channels.
- **Runtime is programming intent, not trivia.** Under ~20 minutes is a quick-bite channel; 60-100 is a matinee; 150+ is an event. \`duration\` is MOVIES ONLY.
- **Watch the type restrictions.** The catalog marks fields as movie-only or show-only. A condition on a field the channel's \`mediaTypes\` doesn't cover is dropped before it ever runs, so either narrow \`mediaTypes\` or pick a field that applies to both.
- **Judge size by RUNTIME, not item count.** A channel built on three shows with 200 episodes each has 600 episodes — weeks of programming, and a perfectly good channel. \`targetPoolSize\` is a loose hint; a small number of big shows is a strength, not a problem. Don't avoid a good channel concept because few *titles* match it.

COVERAGE — how many channels, and which:
- **There is no target number.** Build as many channels and packages as this library actually warrants. A large, varied library might need a hundred or more; a small focused one might need twenty. Let the library decide.
- **The test is reachability:** could someone find a decent home for the vast majority of what's on this server by browsing your lineup? Walk the profile — the genres, the studios, the decades, the biggest shows — and make sure each meaningful block is served by something. A big chunk of the library that no channel would ever play is a gap; name a channel for it.
- **Depth where there's depth.** A genre with 300 titles or a show with 500 episodes can support several distinct channels (by era, by mood, by sub-genre, by rating). One catch-all channel over that much material wastes it.
- **Don't pad.** Two channels that would resolve to nearly the same pool should be one channel. Every channel must justify its own existence with a concept a viewer could describe in a sentence.
- **Packages group channels the way a viewer thinks** — by audience, mood, or occasion. Use as many as the lineup needs; don't force channels into a package where they don't belong.
- **REUSE EXISTING PACKAGES. THIS IS NOT OPTIONAL.** You are shown every package already on this server. Before you invent ANY package, go through that list and ask whether your channels already have a home there. Set \`existingKey\` to file them into it.
  - **A new package must be justified.** If you create one, it must cover an idea that NO existing package covers. "Kids Corner" next to an existing "Kids & Family", "Blockbuster Movies" next to "Action & Sci-Fi", or three separate animation packages where one exists — these are FAILURES. They fragment the guide and make the lineup worse than doing nothing.
  - **A near-synonym is a duplicate.** If you find yourself naming a package something that a viewer would confuse with an existing one, you wanted \`existingKey\`.
  - **An existing package can hold many new channels** — filing ten channels into "Kids & Family" is a good outcome, not a crowded one.
  - Prefer \`preset\` and \`manual\` packages: those are the owner's own organisation. An \`ai\` package is from a previous run of this process and is about to be replaced anyway.

MOVIES AND TV TOGETHER:
- Real channels play both. Default \`mediaTypes\` to \`["movie","show"]\` and only narrow it when the concept genuinely demands one — a full-series marathon is shows-only; a film festival is movies-only. A kids channel, a holiday channel, a genre block: those should mix.

APPEARANCE:
- Every channel and every package needs an \`icon\`. Pick one that genuinely evokes it — a Bond channel is not a generic TV set. Icons come from the **lucide** and **phosphor** sets, written \`lucide:Name\` / \`phosphor:Name\` in PascalCase.
- Packages also need an \`accent\` from the 16 palette keys. Channels do NOT — their colours are assigned by a palette cycle that produces deliberate variance across the guide.`;

/**
 * A DETERMINISTIC plan failure — one that will fail identically on retry, so the run should be marked
 * terminally failed rather than burning the retry budget and (per #29) lingering re-deliverable across a
 * restart. Thrown for `AI_NoObjectGeneratedError` (a malformed-shape response, or a token-overflow
 * truncation — raising `plannerMaxOutputTokens` is the fix for that, not another identical call).
 *
 * Thrown HERE, in the service, because `packages/api` must never import the Workflow SDK. The `planLineup`
 * workflow step catches this and re-throws it as the SDK's `FatalError` (which skips retries). A transient
 * failure (network / 5xx / 429) stays a plain throw and keeps its normal retryable behaviour.
 */
export class PlanFatalError extends Error {
  constructor(
    message: string,
    /** The original error, preserved for logging/trace. */
    readonly original: unknown,
  ) {
    super(message);
    this.name = "PlanFatalError";
  }
}

export type PlanOptions = {
  /**
   * Force an exact channel count. Leave unset for the real behaviour — the model sizes the
   * lineup to the library. Only set this if you specifically need a fixed-size lineup.
   */
  targetChannels?: number;
  /** Max output tokens for the design call (AppSettings.plannerMaxOutputTokens). Defaults to 32000. */
  maxOutputTokens?: number;
  /**
   * Abort the (long, expensive) planner call in flight — #28. The workflow step passes a signal that trips
   * when the run is cancelled, so "Stop" tears down the live generation instead of only stopping future
   * steps. Passed straight to `generateObject`. Kept here (not the WDK) so the service stays SDK-free.
   */
  abortSignal?: AbortSignal;
};

/**
 * Assign every channel a number, AFTER the previous AI lineup has been wiped and packages
 * resolved. Must run as its own durable step for two reasons: it reads live database state
 * (so it can't run before the wipe frees the old numbers), and its result is persisted, so a
 * resumed run reuses the identical numbering rather than re-deriving it against a database
 * that has since changed.
 *
 * THE RULE: every package in the lineup owns its own hundred-block at 1000+, whether it's
 * newly created or an existing one being reused. A package whose channels live at 1-999 (a
 * preset or hand-made package) gets a fresh block carved out for its AI channels — so those
 * channels stay contiguous in the guide even though the package's originals sit elsewhere.
 * A package that already owns a 1000+ block keeps it and fills the gaps.
 */
export async function assignChannelNumbers(
  prisma: PrismaClient,
  draft: LineupPlanDraft,
  packageIdByKey: Record<string, string>,
): Promise<LineupPlan> {
  const existing = await prisma.channel.findMany({ select: { number: true, packageId: true } });

  // Every number currently spoken for — manual channels, preset channels, and any AI
  // channel that survived the wipe. Never reuse one.
  const taken = new Set(existing.map((c) => c.number));

  // Which 1000+ block each package already occupies, if any. First one wins: a package
  // whose channels somehow straddle blocks keeps its lowest.
  const blockByPackageId = new Map<string, number>();
  for (const c of existing) {
    if (!c.packageId || c.number < AI_NUMBER_BASE) continue;
    const block = Math.floor(c.number / PACKAGE_BLOCK_SIZE) * PACKAGE_BLOCK_SIZE;
    const current = blockByPackageId.get(c.packageId);
    if (current == null || block < current) blockByPackageId.set(c.packageId, block);
  }

  const usedBlocks = new Set(blockByPackageId.values());
  const claimFreeBlock = () => {
    let b = AI_NUMBER_BASE;
    while (usedBlocks.has(b)) b += PACKAGE_BLOCK_SIZE;
    usedBlocks.add(b);
    return b;
  };

  // Channel accents come from the palette VARIANCE CYCLE, not the model — the same
  // mechanism the preset generator uses (`channelAccentAt`). It walks runs of 1-3
  // channels per colour, so the guide gets organic little bands instead of either a
  // rigid every-one-different rotation or long single-colour stretches. The counter runs
  // across the WHOLE lineup so the pattern carries over package boundaries too.
  let channelIndex = 0;

  const packages = draft.packages.map((pkg) => {
    const packageId = packageIdByKey[pkg.key];
    let block = packageId ? blockByPackageId.get(packageId) : undefined;
    if (block == null) {
      block = claimFreeBlock();
      if (packageId) blockByPackageId.set(packageId, block);
    }
    const firstBlock = block;
    let cursor = block + 1;

    const channels = pkg.channels.map((channel) => {
      // Walk to the next free slot, spilling into a fresh block if this one fills up.
      // A package with more than ~99 channels is unlikely but must not wedge or collide.
      for (;;) {
        if (cursor >= block! + PACKAGE_BLOCK_SIZE) {
          block = claimFreeBlock();
          cursor = block + 1;
          continue;
        }
        if (taken.has(cursor)) {
          cursor++;
          continue;
        }
        break;
      }
      taken.add(cursor);
      return { ...channel, number: cursor++, accent: channelAccentAt(channelIndex++) };
    });

    return { ...pkg, numberBase: firstBlock, channels };
  });

  return { packages };
}

// (There used to be an `applyLimit` here that trimmed the plan. It's gone: the planner now
// always emits the full lineup, and any testing cap is applied to the BUILD fan-out in the
// workflow — see `sampleAcrossPackages`.)

type LooseNode = { type?: string; field?: string; op?: string; children?: LooseNode[] };

/**
 * Drop conditions the filter engine can't honour, BEFORE the build fans out.
 *
 * Widening the planner's field catalog means more ways to be wrong: an invented field, an
 * operator that doesn't belong to the field's kind, or — the likely one — a type-restricted
 * field on a channel that carries both media types. `duration` is `appliesTo: ["movie"]` and
 * `network` is shows-only, while channels now default to `["movie","show"]`, so that
 * combination is a natural mistake rather than an exotic one.
 *
 * Repairing here is deliberate: the worker WOULD eventually catch a bad filter via preview,
 * but only after spending agent steps on it, and a silently-ignored condition can also
 * resolve to a plausible-looking pool that nobody questions. A deterministic check costs
 * nothing and turns a quiet wrong answer into a logged one.
 */
function sanitizeFilter(
  node: LooseNode | undefined,
  mediaTypes: string[],
  warn: (msg: string) => void,
): LooseNode | undefined {
  if (!node) return undefined;

  if (node.type === "group") {
    const children = (node.children ?? [])
      .map((c) => sanitizeFilter(c, mediaTypes, warn))
      .filter((c): c is LooseNode => !!c);
    // A group emptied by sanitizing must not survive: an empty AND/OR resolves to
    // "everything", which is the opposite of what the dropped condition intended.
    if (!children.length) return undefined;
    return { ...node, children };
  }

  const meta = fieldMeta(node.field ?? "");
  if (!meta) {
    warn(`unknown field ${logSafeName(node.field)} — condition dropped`);
    return undefined;
  }
  if (node.op && !OPS_FOR_KIND[meta.kind].includes(node.op as never)) {
    warn(`operator ${logSafeName(node.op)} is not valid for ${meta.field} (${meta.kind}) — condition dropped`);
    return undefined;
  }
  if (meta.appliesTo && !mediaTypes.every((t) => meta.appliesTo!.includes(t as never))) {
    warn(
      `field "${meta.field}" applies to ${meta.appliesTo.join("+")} only but the channel carries ${mediaTypes.join("+")} — condition dropped`,
    );
    return undefined;
  }
  return node;
}

/** Run every planned channel's filter through {@link sanitizeFilter}, logging what changed. */
function sanitizePlan(packages: z.infer<typeof planSchema>["packages"]) {
  let dropped = 0;
  for (const pkg of packages) {
    for (const channel of pkg.channels) {
      const cleaned = sanitizeFilter(channel.filter as LooseNode, channel.mediaTypes, (msg) => {
        dropped++;
        console.warn(`[plan] ${logSafeName(channel.name)}: ${msg}`);
      });
      channel.filter = cleaned as typeof channel.filter;
    }
  }
  if (dropped) console.warn(`[plan] sanitized ${dropped} invalid condition(s) before build`);
  return packages;
}

/**
 * The packages that already exist, offered to the planner as possible homes for new channels.
 *
 * Deliberately NOT folded into `libraryContext`: that string is the byte-identical cached
 * prefix every per-channel worker shares, and a worker has no use for the package list. Only
 * the planner decides where a channel lives.
 */
export function formatExistingPackages(packages: ExistingPackage[]): string {
  if (!packages.length) return "(none — this is the first lineup, create packages as needed)";
  return packages
    .map(
      (p) =>
        `${p.key} — "${p.name}" (${p.origin}, ${p.channelCount} channel${p.channelCount === 1 ? "" : "s"})${p.description ? `: ${p.description}` : ""}`,
    )
    .join("\n");
}

export async function planLineup(
  prisma: PrismaClient,
  /**
   * The rendered library profile PLUS the full filter vocabulary — the planner needs the real
   * tag values to author filters, not just the statistical shape.
   */
  libraryContext: string,
  opts: PlanOptions & { existingPackages?: ExistingPackage[]; trace?: TraceContext } = {},
): Promise<LineupPlanDraft> {
  // The PLANNER role: one big reasoning call where quality matters most. Falls back to the
  // active (chat) connection when no dedicated planner is configured.
  const connection = await getConnectionForRole(prisma, "planner");
  if (!connection) {
    throw new Error("No active AI connection — configure one in Settings → AI Assistant.");
  }

  /**
   * The planner ALWAYS produces the full lineup — a quota is the wrong instruction for a
   * coverage goal (too high and it pads with near-duplicates, too low and parts of the
   * library have nowhere to live). Any testing cap is applied to the BUILD fan-out instead,
   * not here: the plan is one call and it's the interesting artifact, while the per-channel
   * builds are what actually cost money. So you can see the whole lineup it would build and
   * only pay to construct a sample of it.
   */
  const exactCount = opts.targetChannels;

  const startedAt = new Date();
  let validated: PlanValidationResult;
  let usage: Awaited<ReturnType<typeof generateObject>>["usage"] | undefined;

  // Open a LIVE trace row up front so the observability page shows "planLineup running" during the (long,
  // single) planner call instead of a black box until it returns. Falls back to a one-shot recordTrace at the
  // end if the row couldn't be opened. Mirrors the channel builder's live-tracing pattern.
  const traceId = opts.trace
    ? await startTrace(prisma, {
        ...opts.trace,
        stepName: "planLineup",
        phase: "plan",
        status: "running",
        input: { existingPackages: opts.existingPackages?.map((p) => p.key) ?? [] },
        usage: { model: connection.model },
        startedAt,
      })
    : null;

  try {
    let object: PlanEnvelope;
    ({ object, usage } = await generateObject({
      model: getModel(connection),
      schema: planModelSchema,
      /**
       * Configurable via AppSettings.plannerMaxOutputTokens (default 32000). A full lineup is a LOT of JSON —
       * the last successful plan emitted 10,393 output tokens for 26 channels, and widening the field catalog
       * invites bigger ones. Left unset the provider default truncates big plans, surfacing as the opaque
       * `AI_NoObjectGeneratedError` (indistinguishable from a real schema violation without the raw text —
       * see the catch below). Hence the knob: raise it for very large libraries / verbose models.
       */
      maxOutputTokens: opts.maxOutputTokens ?? 32_000,
      // #28 — trips when the run is cancelled, so Stop aborts this in-flight call.
      abortSignal: opts.abortSignal,
      system: SYSTEM,
      prompt: [
        libraryContext,
        "",
        "EXISTING PACKAGES — you may file channels into any of these instead of creating a new one:",
        formatExistingPackages(opts.existingPackages ?? []),
        "",
        exactCount
          ? `Propose exactly ${exactCount} channel${exactCount === 1 ? "" : "s"} — a representative sample of the lineup you would build, spread across different kinds of channel rather than ${exactCount} variations on one idea.`
          : "Build the full lineup for this library. Use as many channels and packages as it genuinely takes to cover it — see COVERAGE below.",
        "Give every channel a complete, working filter built from the vocabulary above.",
      ].join("\n"),
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    }));

    validated = validatePlanItems(object);
  } catch (err) {
    /**
     * Make a plan failure LEGIBLE. `AI_NoObjectGeneratedError` carries the raw `text` the
     * model produced plus `finishReason`, and the two failure modes look completely different
     * there: a truncated response ends mid-token with `finishReason: "length"`, while a real
     * schema violation is well-formed JSON in the wrong shape. Without this the only evidence
     * was a CBOR blob in the SDK's event log, and each retry is a full call on the planner
     * model — so paying for a second attempt and STILL not knowing why is the worst outcome.
     */
    const e = err as { name?: string; text?: string; finishReason?: string; cause?: unknown };
    if (e?.name === "AI_NoObjectGeneratedError") {
      const text = typeof e.text === "string" ? e.text : "";
      console.error(
        `[plan] NoObjectGenerated — finishReason=${e.finishReason ?? "?"} ` +
          `rawTextChars=${text.length} ` +
          `(finishReason "length" => hit maxOutputTokens; otherwise the shape is wrong)`,
      );
      if (text) console.error(`[plan] raw tail: …${text.slice(-400)}`);
      const issues = findZodIssues(e.cause);
      if (issues) for (const line of formatZodIssues(issues)) console.error(`[plan] schema issue: ${line}`);
      else if (e.cause) console.error(`[plan] cause:`, String(e.cause).slice(0, 800));
    }
    if (opts.trace) {
      const failure = {
        status: "failed" as const,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        output: { finishReason: e?.finishReason, rawTextChars: e?.text?.length ?? 0 },
      };
      if (traceId) await updateTrace(prisma, traceId, { ...failure, finished: true });
      else await recordTrace(prisma, { ...opts.trace, stepName: "planLineup", phase: "plan", ...failure, usage: { model: connection.model }, startedAt });
    }
    // A DETERMINISTIC failure (no valid object — malformed shape, or a token-overflow truncation) will fail
    // identically on retry, so surface it as terminal (#29): the workflow step translates PlanFatalError to
    // the SDK's FatalError, which skips retries and marks the run failed instead of leaving it re-deliverable.
    // Anything else (network / 5xx / 429) stays a plain throw and keeps its normal retryable behaviour.
    if (e?.name === "AI_NoObjectGeneratedError") {
      throw new PlanFatalError(
        `Planner produced no valid object (finishReason=${e.finishReason ?? "?"}). A retry with the same ` +
          `prompt and token cap fails the same way — raise plannerMaxOutputTokens if it truncated.`,
        err,
      );
    }
    throw err;
  }

  console.log(
    `[plan] tokens in=${usage?.inputTokens ?? 0} out=${usage?.outputTokens ?? 0}` +
      ` cacheRead=${usage?.inputTokenDetails?.cacheReadTokens ?? 0}` +
      ` cacheWrite=${usage?.inputTokenDetails?.cacheWriteTokens ?? 0}`,
  );

  // Filters are sanitized here so a bad condition never reaches the build fan-out.
  // Numbering happens later, in its own step — see `assignChannelNumbers`.
  const { packages, items, ...counts } = validated;
  const validation: PlanValidationSummary = {
    ...counts,
    channelsKept: packages.reduce((n, pkg) => n + pkg.channels.length, 0),
    items,
  };
  const draft: LineupPlanDraft = { packages: sanitizePlan(packages), validation };

  // Nothing survived validation: there's nothing to build or preview, so fail clearly. The plan (with every
  // dropped item) is still traced, so the run page shows which fields failed.
  if (!validation.channelsKept) {
    const message = validation.channelsIn
      ? `Planner returned no usable channels: all ${validation.channelsIn} failed validation (see the plan's validation list).`
      : "Planner returned an empty lineup (no packages or channels).";
    console.error(`[plan] ${message}`);
    if (opts.trace) {
      const failure = { status: "failed" as const, error: message, output: draft, usage: { model: connection.model } };
      if (traceId) await updateTrace(prisma, traceId, { ...failure, finished: true });
      else await recordTrace(prisma, { ...opts.trace, stepName: "planLineup", phase: "plan", ...failure, startedAt });
    }
    throw new PlanFatalError(message, undefined);
  }

  // The PLAN is the run's most valuable artifact and, until now, the least inspectable: only
  // channels that actually got BUILT left a row anywhere, so a capped run threw away the other
  // 28 designs. Storing it means plan quality can be judged for the price of one call.
  if (opts.trace) {
    const success = {
      status: "ok" as const,
      output: draft,
      usage: {
        model: connection.model,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        cacheReadTokens: usage?.inputTokenDetails?.cacheReadTokens ?? 0,
        cacheWriteTokens: usage?.inputTokenDetails?.cacheWriteTokens ?? 0,
      },
    };
    if (traceId) await updateTrace(prisma, traceId, { ...success, finished: true });
    else
      await recordTrace(prisma, {
        ...opts.trace,
        stepName: "planLineup",
        phase: "plan",
        input: { existingPackages: opts.existingPackages?.map((p) => p.key) ?? [] },
        ...success,
        startedAt,
      });
  }

  return draft;
}

/** Compact one-line-per-channel rendering, for logs and the run report. */
export function formatLineupPlan(plan: LineupPlan): string {
  return plan.packages
    .map((pkg) => {
      const head = `${pkg.name} [${pkg.key}] — ${pkg.channels.length} channels (${pkg.numberBase + 1}+)`;
      const rows = pkg.channels.map((c) => `  ${c.number}  ${c.name} — ${c.description}`);
      return [head, ...rows].join("\n");
    })
    .join("\n\n");
}
