import { Check, Clock } from "lucide-react";
import type { ReactNode } from "react";
import { FaWindows, FaApple, FaLinux, FaDocker, FaAndroid, FaChrome } from "react-icons/fa";
import { getHeroDownloads } from "@/lib/releases";
import { APP_STORE_APPLE, PLAY_STORE, AMAZON_APPSTORE, ROKU_CHANNEL_STORE } from "@/lib/store-links";

/**
 * Airwave's download matrix for the /docs/downloads page — a scannable table of every client and server
 * build, which OS each is for, where to get it, and its status. Mirrors PlatformMatrix's styling. Desktop
 * + server rows resolve the **exact** versioned asset off the latest GitHub Release (same `getHeroDownloads`
 * the homepage hero uses, cached hourly) so a click downloads the right file directly instead of dumping
 * the visitor on the releases page; if an asset is ever missing it falls back to the releases page. Store /
 * sideload rows point at their stable listing URLs.
 */

// Stable, non-versioned links. Fill the store URLs as each store listing goes live.
const GHCR = "https://github.com/Quixomatic/Airwave/pkgs/container/airwave";
const REPO = "https://github.com/Quixomatic/Airwave";
const SELF_HOST = "/docs/self-hosting";
// Apple TV + iPad share one universal App Store listing; Google Play covers Android TV / Google TV; Fire TV
// and Roku have their own stores (Amazon Appstore, Roku Channel Store). All come from lib/store-links.ts.
// `href: APP_STORE_APPLE || undefined` → a plain-text cell until the App ID is filled in, then a live link.

type Status = "available" | "beta" | "planned";

const STATUS: Record<Status, { label: string; icon: ReactNode; className: string }> = {
  available: { label: "Available", icon: <Check className="size-3.5" />, className: "bg-emerald-500/10 text-emerald-500" },
  beta: { label: "In testing", icon: <Clock className="size-3.5" />, className: "bg-amber-500/10 text-amber-500" },
  planned: { label: "Planned", icon: <Clock className="size-3.5" />, className: "bg-fd-muted text-fd-muted-foreground" },
};

function Badge({ status, override }: { status: Status; override?: string }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${s.className}`}>
      {s.icon}
      {override ?? s.label}
    </span>
  );
}

type Row = {
  platform: string;
  sub?: string;
  Icon: React.ComponentType<{ className?: string }>;
  delivery: string;
  href?: string; // omitted → the "Get it" cell is plain text (e.g. a store listing not yet public)
  getLabel: string;
  external?: boolean;
  status: Status;
  statusLabel?: string;
};

function DownloadTable({ caption, rows }: { caption: string; rows: Row[] }) {
  return (
    <div className="my-6 overflow-x-auto rounded-lg border border-fd-border">
      <table className="!my-0 w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-fd-border bg-fd-card/40 text-left text-fd-muted-foreground">
            <th className="px-4 py-2.5 font-medium">Platform</th>
            <th className="px-4 py-2.5 font-medium">Delivery</th>
            <th className="px-4 py-2.5 font-medium">Get it</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.platform} className={i < rows.length - 1 ? "border-b border-fd-border/60" : ""}>
              <td className="px-4 py-3 font-medium text-fd-foreground">
                <span className="inline-flex items-center gap-2">
                  <r.Icon className="size-4 shrink-0 text-fd-muted-foreground" />
                  {r.platform}
                  {r.sub ? <span className="font-normal text-fd-muted-foreground"> · {r.sub}</span> : null}
                </span>
              </td>
              <td className="px-4 py-3 text-fd-muted-foreground">{r.delivery}</td>
              <td className="px-4 py-3">
                {r.href ? (
                  <a
                    href={r.href}
                    {...(r.external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
                    className="font-medium text-brand hover:underline"
                  >
                    {r.getLabel}
                  </a>
                ) : (
                  <span className="text-fd-muted-foreground">{r.getLabel}</span>
                )}
              </td>
              <td className="px-4 py-3">
                <Badge status={r.status} override={r.statusLabel} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export async function ClientDownloads() {
  const dl = await getHeroDownloads();
  const rows: Row[] = [
    { platform: "Apple TV", sub: "tvOS", Icon: FaApple, delivery: "Native app", href: APP_STORE_APPLE || undefined, getLabel: "App Store", external: true, status: "available" },
    { platform: "iPad", sub: "iPadOS", Icon: FaApple, delivery: "Native app", href: APP_STORE_APPLE || undefined, getLabel: "App Store", external: true, status: "available" },
    { platform: "iPhone", sub: "iOS", Icon: FaApple, delivery: "Native app", getLabel: "App Store", status: "planned", statusLabel: "Coming soon" },
    { platform: "Android phone", sub: "Android", Icon: FaAndroid, delivery: "Native app", getLabel: "Google Play", status: "planned", statusLabel: "Coming soon" },
    { platform: "Android TV / Google TV", Icon: FaAndroid, delivery: "Native app", href: PLAY_STORE, getLabel: "Google Play", external: true, status: "available" },
    { platform: "Fire TV", Icon: FaAndroid, delivery: "Native app", href: AMAZON_APPSTORE, getLabel: "Amazon Appstore", external: true, status: "available" },
    { platform: "Roku", Icon: FaChrome, delivery: "Native channel", href: ROKU_CHANNEL_STORE, getLabel: "Roku Channel Store", external: true, status: "available" },
    { platform: "LG webOS", Icon: FaChrome, delivery: "Packaged web app", href: REPO, getLabel: "Sideload / from source", external: true, status: "available", statusLabel: "Sideload" },
    { platform: "Samsung", sub: "Tizen", Icon: FaChrome, delivery: "Packaged web app", href: REPO, getLabel: "Sideload / from source", external: true, status: "available", statusLabel: "Sideload" },
    { platform: "Windows", sub: "x64", Icon: FaWindows, delivery: "Desktop app (Tauri)", href: dl.client.windows, getLabel: "Download (.exe)", external: true, status: "available" },
    { platform: "macOS", sub: "Apple Silicon", Icon: FaApple, delivery: "Desktop app (Tauri)", href: dl.client.macos, getLabel: "Download (.dmg)", external: true, status: "available" },
    { platform: "macOS", sub: "Intel", Icon: FaApple, delivery: "Desktop app (Tauri)", href: dl.client.macosIntel, getLabel: "Download (.dmg)", external: true, status: "available" },
    { platform: "Linux", sub: "x64", Icon: FaLinux, delivery: "Desktop app (Tauri)", href: dl.client.linux, getLabel: "Download (.AppImage)", external: true, status: "available" },
    { platform: "Any browser", Icon: FaChrome, delivery: "Web player", href: SELF_HOST, getLabel: "Self-host (tvweb role)", status: "available" },
  ];
  return <DownloadTable caption="Airwave client downloads by platform" rows={rows} />;
}

export async function ServerDownloads() {
  const dl = await getHeroDownloads();
  const rows: Row[] = [
    { platform: "Docker", sub: "any OS", Icon: FaDocker, delivery: "Container image", href: GHCR, getLabel: "ghcr.io/quixomatic/airwave", external: true, status: "available", statusLabel: "Recommended" },
    { platform: "Windows", sub: "x64", Icon: FaWindows, delivery: "One-click installer", href: dl.server.windows, getLabel: "Download (.exe)", external: true, status: "available" },
    { platform: "macOS", sub: "Apple Silicon", Icon: FaApple, delivery: "One-click installer", href: dl.server.macos, getLabel: "Download (.dmg)", external: true, status: "available" },
    { platform: "macOS", sub: "Intel", Icon: FaApple, delivery: "One-click installer", href: dl.server.macosIntel, getLabel: "Download (.dmg)", external: true, status: "available" },
    { platform: "Linux", sub: "x64", Icon: FaLinux, delivery: "One-click installer", href: dl.server.linux, getLabel: "Download (.tar.gz)", external: true, status: "available" },
  ];
  return <DownloadTable caption="Airwave server downloads by OS" rows={rows} />;
}
