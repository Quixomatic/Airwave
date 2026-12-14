import type { PrismaClient } from "@airwave/db";

import { notFound } from "../errors";
import { isProblemOutcome } from "./diagnostics";

/**
 * "Copy for GitHub": one play-log row rendered as a self-contained Markdown block a user can paste into an
 * issue. Built only from what the server already stores — the row, the reporting device, and that device's
 * recent rows (which shows whether the problem followed a program change) — so it works with every client
 * version; rows from newer clients also carry a `diagnostics` object, appended verbatim.
 */

export type ReportLog = {
  outcome: string | null;
  error: string | null;
  createdAt: Date;
  channelName: string | null;
  title: string | null;
  ratingKey: string | null;
  mode: string | null;
  connection: string | null;
  sourceContainer: string | null;
  sourceVideoCodec: string | null;
  sourceAudioCodec: string | null;
  decision: unknown;
  decodedWidth: number | null;
  decodedHeight: number | null;
  diagnostics: unknown;
};

export type ReportDevice = {
  deviceId: string;
  platform: string | null;
  model: string | null;
  osVersion: string | null;
  userAgent: string | null;
  screenWidth: number | null;
  screenHeight: number | null;
  hdr: boolean | null;
};

export type ReportInput = {
  serverVersion?: string | null;
  log: ReportLog;
  deviceId: string | null;
  device: ReportDevice | null;
  /** This device's rows up to and including `log`, oldest first (empty when the row has no device id). */
  recent: ReportLog[];
};

/** How many of the device's rows (including the problem row) the report's activity table shows. */
export const REPORT_RECENT_ROWS = 10;

const dash = (v: string | number | null | undefined) => (v == null || v === "" ? "—" : String(v));

/** Table-cell safe: no newlines, escaped pipes, bounded length. */
function cell(v: string | null | undefined, max = 120): string {
  if (!v) return "";
  const flat = v.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function delivery(l: ReportLog): string {
  return [l.mode, l.connection].filter(Boolean).join(" · ") || "—";
}

/** A client-stored JSON field as text — only strings/numbers (anything else, e.g. a nested object, is ignored). */
const scalar = (v: unknown): string | null => (typeof v === "string" || typeof v === "number" ? String(v) : null);

function decisionText(decision: unknown): string {
  if (!decision || typeof decision !== "object") return "—";
  const d = decision as Record<string, unknown>;
  const part = (kind: string, dec: unknown, codec: unknown) => {
    const decText = scalar(dec);
    const codecText = scalar(codec);
    return decText ? `${kind} ${decText}${codecText ? ` (${codecText})` : ""}` : null;
  };
  const parts = [part("video", d.videoDecision, d.videoCodec), part("audio", d.audioDecision, d.audioCodec)].filter(
    Boolean,
  );
  const container = scalar(d.container);
  if (container) parts.push(`container ${container}`);
  return parts.length ? parts.join(", ") : "—";
}

/** Signed offset of `at` relative to the problem time, e.g. "-12m 03s" / "0s". */
function relTo(at: Date, problem: Date): string {
  const total = Math.round((at.getTime() - problem.getTime()) / 1000);
  if (total === 0) return "0s";
  const sign = total < 0 ? "-" : "+";
  const s = Math.abs(total);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => n.toString().padStart(2, "0");
  if (h > 0) return `${sign}${h}h ${two(m)}m`;
  if (m > 0) return `${sign}${m}m ${two(sec)}s`;
  return `${sign}${sec}s`;
}

const shortId = (id: string) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

export function formatPlaybackReport(input: ReportInput): string {
  const { log, device, recent } = input;
  const lines: string[] = [];

  lines.push("### Airwave playback report", "");
  lines.push(`- **Airwave server:** ${dash(input.serverVersion)}`);
  lines.push(`- **When:** ${log.createdAt.toISOString()}`);
  lines.push(`- **Outcome:** ${dash(log.outcome)}`);
  if (log.error) lines.push(`- **Detail:** ${cell(log.error, 500)}`);
  lines.push("");

  lines.push("**Playback**", "");
  lines.push(`- Channel: ${dash(log.channelName)}`);
  lines.push(`- Program: ${dash(log.title)}${log.ratingKey ? ` (ratingKey ${log.ratingKey})` : ""}`);
  lines.push(`- Delivery: ${delivery(log)}`);
  lines.push(
    `- Source: ${[log.sourceContainer, log.sourceVideoCodec, log.sourceAudioCodec].map(dash).join(" / ")}`,
  );
  lines.push(`- Plex decision: ${decisionText(log.decision)}`);
  if (log.decodedWidth && log.decodedHeight) lines.push(`- Decoded: ${log.decodedWidth}×${log.decodedHeight}`);
  lines.push("");

  lines.push("**Device**", "");
  if (device) {
    lines.push(`- Platform: ${dash(device.platform)} · OS ${dash(device.osVersion)} · ${dash(device.model)}`);
    if (device.screenWidth && device.screenHeight) {
      lines.push(`- Screen: ${device.screenWidth}×${device.screenHeight}${device.hdr ? " · HDR" : ""}`);
    }
    if (device.userAgent) lines.push(`- User agent: ${cell(device.userAgent, 200)}`);
    lines.push(`- Device id: ${shortId(device.deviceId)}`);
  } else {
    lines.push(input.deviceId ? `- Device id: ${shortId(input.deviceId)} (not registered)` : "- Unknown device");
  }
  lines.push("");

  lines.push("**Client diagnostics**", "");
  if (log.diagnostics != null) {
    lines.push("```json", JSON.stringify(log.diagnostics, null, 2), "```");
  } else {
    lines.push("_None: this app version doesn't send extended diagnostics._");
  }
  lines.push("");

  if (recent.length > 0) {
    lines.push("**Recent activity on this device** (time relative to this report)", "");
    lines.push("| When | Outcome | Program | Delivery | Detail |", "|---|---|---|---|---|");
    for (const r of recent) {
      const outcome = isProblemOutcome(r.outcome) ? `**${cell(r.outcome)}**` : cell(r.outcome);
      lines.push(
        `| ${relTo(r.createdAt, log.createdAt)} | ${outcome || "—"} | ${cell(r.title, 60) || "—"} | ${delivery(r)} | ${cell(r.error)} |`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

const LOG_SELECT = {
  id: true,
  deviceId: true,
  outcome: true,
  error: true,
  createdAt: true,
  channelId: true,
  channelName: true,
  title: true,
  ratingKey: true,
  mode: true,
  connection: true,
  sourceContainer: true,
  sourceVideoCodec: true,
  sourceAudioCodec: true,
  decision: true,
  decodedWidth: true,
  decodedHeight: true,
  diagnostics: true,
} as const;

/** Load one play-log row + its device context and render the GitHub report. */
export async function buildPlaybackLogReport(
  prisma: PrismaClient,
  id: string,
  opts: { serverVersion?: string | null } = {},
) {
  const log = await prisma.playbackLog.findUnique({ where: { id }, select: LOG_SELECT });
  if (!log) throw notFound("Play log not found.");
  const [channel, device, recentDesc] = await Promise.all([
    // Clients send the channel id but not always its name (tv-native never does), so resolve it here.
    !log.channelName && log.channelId
      ? prisma.channel.findUnique({ where: { id: log.channelId }, select: { name: true, number: true } })
      : null,
    log.deviceId
      ? prisma.tvDevice.findUnique({
          where: { deviceId: log.deviceId },
          select: {
            deviceId: true,
            platform: true,
            model: true,
            osVersion: true,
            userAgent: true,
            screenWidth: true,
            screenHeight: true,
            hdr: true,
          },
        })
      : null,
    // History is per device; a row with no device id can't be tied to one, so it gets none (mixing every
    // unidentified device on the account would misattribute other titles/errors to this incident).
    log.deviceId
      ? prisma.playbackLog.findMany({
          where: { deviceId: log.deviceId, createdAt: { lte: log.createdAt } },
          orderBy: { createdAt: "desc" },
          take: REPORT_RECENT_ROWS,
          select: LOG_SELECT,
        })
      : Promise.resolve([]),
  ]);
  const markdown = formatPlaybackReport({
    serverVersion: opts.serverVersion,
    log: channel ? { ...log, channelName: `${channel.name} (ch ${channel.number})` } : log,
    deviceId: log.deviceId,
    device,
    recent: recentDesc.reverse(),
  });
  return { markdown };
}
