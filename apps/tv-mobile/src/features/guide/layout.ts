import * as LucideIcons from "lucide-react-native";
import type { ComponentType } from "react";

import type { GuideGridProgram } from "@/lib/api";

/**
 * The phone guide's layout. The helpers below are copied from apps/tv-native/src/features/guide/layout.ts at 42233ae4
 * (hexA, fmtTime, fmtDay, subLine, audioBadge, channelIcon). The sizes are the phone's: tv-native scales its grid off
 * the screen width, which on a phone would make a half-hour show about 50 pt wide, so the rail and rows are fixed
 * here and the 180-minute window scrolls sideways.
 */
export const RAIL_W = 92;
export const ROW_H = 72;
export const PPM = 3.4; // points per minute
export const CELL_GAP = 6;
export const HEADER_H = 34;

/** hex (#rrggbb) + alpha → rgba(). */
export function hexA(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export const fmtTime = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const fmtDay = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" });

export function subLine(g: GuideGridProgram["guide"]): string {
  const parts: string[] = [];
  if (g.season != null && g.episode != null) parts.push(`S${g.season}, E${g.episode}`);
  if (g.contentRating) parts.push(g.contentRating);
  if (g.durationMs) parts.push(`${Math.round(g.durationMs / 60000)}m`);
  return parts.join(" · ");
}

export const audioBadge = (ch?: number) => (ch === 8 ? "7.1" : ch === 6 ? "5.1" : ch === 2 ? "Stereo" : ch === 1 ? "Mono" : ch ? `${ch} ch` : null);

type IconCmp = ComponentType<{ size?: number; color?: string; fill?: string }>;
const LUCIDE = LucideIcons as unknown as Record<string, IconCmp>;

/** Resolve a channel's stored icon id (`lucide:Radio`) to its lucide component. */
export function channelIcon(id?: string | null): IconCmp {
  if (id && id.startsWith("lucide:")) return LUCIDE[id.slice(7)] ?? LucideIcons.Radio;
  return LucideIcons.Radio;
}
