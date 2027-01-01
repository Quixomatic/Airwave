/**
 * The cards read the tools' answers by field name (./model.ts), and the tools know nothing of cards. This file makes
 * the compiler hold the two together: every field a card reads is named here against the tool's own return type, so
 * renaming one in packages/api services/agent/tools.ts is a type error here instead of a card that silently
 * disappears. Types only; nothing of the server is bundled.
 */
import type * as tools from "@airwave/api/services/agent/tools";

type Tools = typeof tools;
type Out<Name extends keyof Tools> = Tools[Name] extends (...args: never[]) => infer R ? Awaited<R> : never;
/** `Keys` must all be fields of `T`. */
type Reads<T, Keys extends keyof T> = Keys;
type Preview = Reads<tools.PreviewResult, "totalItems" | "showCount" | "movieCount" | "items">;
type Channel = Out<"getChannel">;

export type CardContract = [
  Preview,
  Reads<tools.PreviewItem, "ratingKey" | "title" | "year" | "episodes" | "seasons" | "guide">,
  Reads<tools.PreviewItem["guide"], "title" | "type" | "year" | "thumb" | "showTitle" | "showThumb" | "season" | "episode">,
  Reads<Out<"previewFilter">, Preview>,
  Reads<Out<"previewMembership">, Preview>,
  Reads<Out<"previewManual">, Preview>,
  Reads<Out<"previewChannel">, Preview>,
  Reads<Out<"searchTitles">, Preview>,
  Reads<Out<"listChannels">[number], "id" | "number" | "name" | "enabled" | "aiGenerated" | "package" | "mode">,
  Reads<Channel, "id" | "number" | "name" | "enabled" | "ordering" | "sortField" | "sortDir" | "icon" | "tint" | "description" | "package" | "aiGenerated" | "mode">,
  Reads<Extract<Channel, { filter: unknown }>, "mediaTypes" | "filter">,
  Reads<Extract<Channel, { sources: unknown }>, "sources">,
  Reads<Extract<Channel, { manualSample: unknown }>, "manualItemCount" | "manualSample">,
  Reads<tools.ManualItemLabel, "ratingKey" | "title" | "type" | "showTitle" | "season" | "episode" | "thumb" | "available">,
  Reads<Out<"listChannelItems">, "count" | "items">,
  Reads<Out<"listPackages">[number], "id" | "name" | "description" | "aiGenerated" | "channelCount">,
  Reads<Out<"getPackage">, "id" | "name" | "description" | "icon" | "tint" | "aiGenerated" | "channels">,
  Reads<Out<"getPackage">["channels"][number], "id" | "number" | "name" | "enabled">,
  Reads<Out<"listMediaSources">[number], "id" | "name" | "libraries" | "itemCounts">,
  Reads<Out<"listMediaSources">[number]["libraries"][number], "name" | "type">,
  Reads<Out<"libraryOverview">, "movies" | "shows" | "episodes">,
  Reads<Out<"discoverFieldValues">, "field" | "values">,
  Reads<Out<"listPlaylists">[number], "key" | "title" | "itemCount" | "smart">,
  Reads<Out<"listCollections">[number], "key" | "title" | "childCount" | "smart" | "library">,
  Reads<Out<"showEpisodes">[number], "season" | "episodes">,
  Reads<Out<"showEpisodes">[number]["episodes"][number], "ratingKey" | "title" | "episode">,
  Reads<Out<"createChannel">, "id" | "number">,
  Reads<Out<"addChannelSources">, "sources">,
  Reads<Out<"addChannelItems">, "count">,
  Reads<Out<"updateChannels">, "updated">,
  Reads<Out<"createPackage">, "id">,
  Reads<Out<"clearAiGenerated">, "channelsDeleted" | "packagesDeleted" | "packagesKept">,
  Reads<tools.ChannelInput, "name" | "mediaTypes" | "filter" | "sources" | "manualItemKeys" | "ordering" | "sortField" | "sortDir" | "packageId" | "number" | "callsign" | "icon" | "tint" | "description" | "enabled">,
];
