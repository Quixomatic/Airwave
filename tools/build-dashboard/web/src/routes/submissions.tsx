import { Badge } from "@airwave/ui/components/badge";
import { Button } from "@airwave/ui/components/button";
import { Link } from "@tanstack/react-router";
import { APPLE_PLATFORM_LABEL, PLAY_TRACK_LABEL, STORE_APPS } from "@shared/stores";
import type { EasSubmission, PlayRelease, TestFlightBuild } from "@shared/types";
import { RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { BrandIcon } from "@/components/brand-icon";
import { PageHeader } from "@/components/layout";
import { SourceFrame } from "@/components/source-frame";
import { useStores } from "@/hooks/queries";
import { relativeTime } from "@/lib/format";

const appLabel = (id: string) => STORE_APPS.find((a) => a.id === id)?.label ?? id;

type Look = "success" | "info" | "warning" | "error" | "outline";
const PROCESSING: Record<string, Look> = { VALID: "success", PROCESSING: "info", FAILED: "error", INVALID: "error" };
const PLAY_STATE: Record<string, Look> = { PUBLISHED: "success", APPROVED_NOT_PUBLISHED: "info", IN_REVIEW: "info", DRAFT: "warning", NOT_APPROVED: "error" };
const EAS_STATE: Record<string, Look> = { FINISHED: "success", IN_PROGRESS: "info", IN_QUEUE: "info", AWAITING_BUILD: "info", ERRORED: "error", CANCELED: "outline" };
const pretty = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function RunLinks({ ids }: { ids: number[] }) {
  if (ids.length === 0) return null;
  return (
    <span className="text-xs">
      {ids.map((id) => (
        <Link key={id} to="/runs/$runId" params={{ runId: String(id) }} className="me-2 underline">
          run {id}
        </Link>
      ))}
    </span>
  );
}

export function SubmissionsPage() {
  const { query, refresh } = useStores();
  const data = query.data;
  return (
    <>
      <PageHeader
        title="Submissions"
        subtitle={
          <>
            Read-only status from App Store Connect, Google Play and EAS.{" "}
            {data && <span>Checked {relativeTime(data.fetchedAt)}.</span>}
          </>
        }
        actions={
          <Button variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate(undefined, { onError: (e) => toast.error(e.message) })}>
            <RefreshCwIcon aria-hidden className={refresh.isPending ? "animate-spin" : ""} />
            Refresh
          </Button>
        }
      />
      {query.isError && <p className="mb-4 text-destructive text-sm">{query.error.message}</p>}

      <SourceFrame<TestFlightBuild>
        icon="apple"
        title="TestFlight"
        description="The newest builds per app and platform, with Apple's processing and beta state."
        result={data?.testflight}
        loading={query.isPending}
        empty="No builds on App Store Connect yet."
      >
        {(items) => (
          <ul className="divide-y">
            {items.map((b) => (
              <li key={`${b.appId}-${b.platform}-${b.version}-${b.buildNumber}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3">
                <span className="grid size-8 place-items-center rounded-lg bg-muted">
                  <BrandIcon icon={b.platform === "TV_OS" ? "appletv" : "apple"} />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{appLabel(b.appId)}</span>
                    <span className="text-muted-foreground text-sm">{APPLE_PLATFORM_LABEL[b.platform]}</span>
                    <span className="font-mono text-sm">
                      {b.version} ({b.buildNumber})
                    </span>
                    {b.expired && <Badge variant="outline">Expired</Badge>}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    Uploaded {relativeTime(b.uploadedAt)}
                    {b.internalState ? ` · internal: ${pretty(b.internalState)}` : ""}
                    {b.externalState ? ` · external: ${pretty(b.externalState)}` : ""} <RunLinks ids={b.runId ? [b.runId] : []} />
                  </span>
                </span>
                <Badge variant={PROCESSING[b.processingState] ?? "outline"} size="lg">
                  {pretty(b.processingState)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </SourceFrame>

      <SourceFrame<PlayRelease>
        icon="play"
        title="Google Play"
        description={`Releases on the internal, closed, open and production tracks. Read at most every 20 minutes (Google allows about 15 reads an hour)${data?.play.asOf ? `; last read ${relativeTime(data.play.asOf)}` : ""}.`}
        result={data?.play}
        loading={query.isPending}
        empty="No releases on any track yet."
      >
        {(items) => (
          <ul className="divide-y">
            {items.map((r) => (
              <li key={`${r.packageName}-${r.track}-${r.name}-${r.versionCodes.join(",")}-${r.state}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3">
                <span className="grid size-8 place-items-center rounded-lg bg-muted">
                  <BrandIcon icon="android" />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{appLabel(r.appId)}</span>
                    <span className="text-muted-foreground text-sm">{PLAY_TRACK_LABEL[r.track] ?? r.track}</span>
                    <span className="font-mono text-sm">{r.name || "—"}</span>
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    {r.packageName} · versionCode {r.versionCodes.join(", ") || "—"} <RunLinks ids={r.runIds} />
                  </span>
                </span>
                <Badge variant={PLAY_STATE[r.state] ?? "outline"} size="lg">
                  {pretty(r.state)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </SourceFrame>

      <SourceFrame<EasSubmission>
        icon="expo"
        title="EAS Submit"
        description="Uploads made with eas submit (iOS phone and Android). Apple TV and iPad upload with altool, so they only appear under TestFlight."
        result={data?.eas}
        loading={query.isPending}
        empty="No eas submit history."
      >
        {(items) => (
          <ul className="divide-y">
            {items.map((s) => (
              <li key={s.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3">
                <span className="grid size-8 place-items-center rounded-lg bg-muted">
                  <BrandIcon icon={s.platform === "IOS" ? "apple" : "android"} />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{appLabel(s.appId)}</span>
                    <span className="text-muted-foreground text-sm">{s.platform === "IOS" ? "TestFlight" : `Play ${s.androidTrack ?? ""}`.trim()}</span>
                    {s.androidReleaseStatus && <span className="text-muted-foreground text-xs">{pretty(s.androidReleaseStatus)}</span>}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    {relativeTime(s.createdAt)}
                    {s.error ? <span className="text-destructive"> · {s.error}</span> : ""}
                  </span>
                </span>
                <Badge variant={EAS_STATE[s.status] ?? "outline"} size="lg">
                  {pretty(s.status)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </SourceFrame>
    </>
  );
}
