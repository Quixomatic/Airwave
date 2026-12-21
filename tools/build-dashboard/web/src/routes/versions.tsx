import { Frame, FramePanel } from "@airwave/ui/components/frame";
import { gapSize, hasGap, versionRows } from "@shared/versions";

import { BrandIcon } from "@/components/brand-icon";
import { PageHeader } from "@/components/layout";
import { useStores } from "@/hooks/queries";

export function VersionsPage() {
  const { query } = useStores();
  const rows = query.data ? versionRows(query.data) : [];
  const missing = query.data
    ? [
        query.data.easVersions.ok ? null : "EAS",
        query.data.testflight.ok ? null : "App Store Connect",
        query.data.play.ok ? null : "Google Play",
      ].filter(Boolean)
    : [];
  return (
    <>
      <PageHeader title="Versions" subtitle="EAS's remote build counters next to the newest build each store has. The next build uses EAS's number + 1." />
      {missing.length > 0 && <p className="mb-4 text-muted-foreground text-sm">No data from {missing.join(", ")} (add or fix the credential in Settings).</p>}
      {query.data?.play.note && (
        <p className="mb-4 text-warning text-sm">Google Play: {query.data.play.note} Android rows use that older read, so no missing-number warnings are shown for them.</p>
      )}
      {query.isError && <p className="mb-4 text-destructive text-sm">{query.error.message}</p>}
      <Frame>
        <FramePanel className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground text-xs">
              <tr>
                <th className="px-5 py-2 font-normal">Listing</th>
                <th className="px-3 py-2 font-normal">app.json (main)</th>
                <th className="px-3 py-2 font-normal">EAS counter</th>
                <th className="px-3 py-2 font-normal">Newest in store</th>
              </tr>
            </thead>
            <tbody className="divide-y border-t">
              {query.isPending && (
                <tr>
                  <td colSpan={4} className="px-5 py-4 text-muted-foreground">
                    Asking the stores…
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-2 font-medium">
                      <BrandIcon icon={r.icon} />
                      {r.label}
                    </span>
                    <span className="block text-muted-foreground text-xs">
                      {r.identifier}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono">{r.appVersion ?? "—"}</td>
                  <td className="px-3 py-3 font-mono">{r.eas ?? "—"}</td>
                  <td className="px-3 py-3">
                    <span className="font-mono">{r.store ?? "—"}</span>
                    {r.storeWhere && <span className="ms-2 text-muted-foreground text-xs">{r.storeWhere}</span>}
                    {hasGap(r) && (
                      <span className="block text-warning text-xs">
                        EAS is at {r.eas}; {gapSize(r)} number{gapSize(r) === 1 ? "" : "s"} never reached {r.storeWhere?.startsWith("Play") ? "Play" : "TestFlight"}
                        {r.offStoreTargets ? ` (${r.offStoreTargets} builds use this counter too)` : ""}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </FramePanel>
      </Frame>
    </>
  );
}
