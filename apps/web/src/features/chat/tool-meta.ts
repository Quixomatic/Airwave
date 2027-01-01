/** What the transcript says of each assistant tool: its line of work, its icon, and when its card shows. */
import type { CardTiming } from "@airwave/ui/lib/chat-transcript";
import { Blocks, Eye, Hash, Library, ListVideo, type LucideIcon, Pencil, Plus, Search, SlidersHorizontal, Sparkles, Trash2, Tv } from "lucide-react";

import { type CardKind, isWrite } from "./cards/model";

type Meta = { title: string; icon: LucideIcon; timing: CardTiming; kind: CardKind; slot?: string };

/** The newest preview of a turn keeps its card; the ones it refined fold into the work. */
const preview = (title: string): Meta => ({ title, icon: Eye, timing: "latest", kind: "media", slot: "preview" });

const TOOLS: Record<string, Meta> = {
  list_media_sources: { title: "Checking your media sources", icon: Library, timing: "answer", kind: "library" },
  library_overview: { title: "Counting the library", icon: Library, timing: "answer", kind: "library" },
  list_filter_fields: { title: "Reading the filter fields", icon: SlidersHorizontal, timing: "never", kind: "values" },
  discover_field_values: { title: "Looking up real values", icon: Search, timing: "answer", kind: "values" },
  // A search is mostly a step to something else; the ones that found something show with the answer.
  search_titles: { title: "Searching titles", icon: Search, timing: "record", kind: "media" },
  preview_filter: preview("Previewing the filter"),
  preview_membership: preview("Previewing playlists and collections"),
  preview_manual: preview("Previewing hand-picked items"),
  preview_channel: preview("Previewing the channel"),
  list_playlists: { title: "Listing playlists", icon: ListVideo, timing: "answer", kind: "collections" },
  list_collections: { title: "Listing collections", icon: ListVideo, timing: "answer", kind: "collections" },
  show_episodes: { title: "Listing episodes", icon: ListVideo, timing: "record", kind: "episodes" },
  list_channels: { title: "Listing channels", icon: Tv, timing: "answer", kind: "channels" },
  get_channel: { title: "Opening the channel", icon: Tv, timing: "record", kind: "channel" },
  list_channel_items: { title: "Listing hand-picked items", icon: ListVideo, timing: "record", kind: "items" },
  list_packages: { title: "Listing packages", icon: Blocks, timing: "answer", kind: "packages" },
  get_package: { title: "Opening the package", icon: Blocks, timing: "record", kind: "package" },

  create_channel: { title: "Creating the channel", icon: Plus, timing: "change", kind: "channel" },
  update_channel: { title: "Updating the channel", icon: Pencil, timing: "change", kind: "channel" },
  delete_channel: { title: "Deleting the channel", icon: Trash2, timing: "change", kind: "channel" },
  add_channel_sources: { title: "Adding sources", icon: Plus, timing: "change", kind: "channel" },
  remove_channel_sources: { title: "Removing sources", icon: Trash2, timing: "change", kind: "channel" },
  add_channel_items: { title: "Adding items", icon: Plus, timing: "change", kind: "channel" },
  remove_channel_items: { title: "Removing items", icon: Trash2, timing: "change", kind: "channel" },
  update_channels: { title: "Updating channels", icon: Pencil, timing: "change", kind: "result" },
  renumber_channels: { title: "Renumbering channels", icon: Hash, timing: "change", kind: "result" },
  create_package: { title: "Creating the package", icon: Plus, timing: "change", kind: "package" },
  update_package: { title: "Updating the package", icon: Pencil, timing: "change", kind: "package" },
  delete_package: { title: "Deleting the package", icon: Trash2, timing: "change", kind: "package" },
  clear_ai_generated: { title: "Clearing what the assistant made", icon: Trash2, timing: "change", kind: "result" },
};

/** A tool this version doesn't know still gets a line: its name as words. */
export function toolMeta(tool: string): Meta {
  if (Object.hasOwn(TOOLS, tool)) return TOOLS[tool]!;
  const words = tool.replace(/_/g, " ");
  return { title: words.charAt(0).toUpperCase() + words.slice(1), icon: Sparkles, timing: "never", kind: "result" };
}

/** Tools that only read: a failed turn made of them can be sent again. */
export const isLookup = (tool: string): boolean => Object.hasOwn(TOOLS, tool) && !isWrite(tool);
