import { buttonVariants } from "@airwave/ui/components/button";
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@airwave/ui/components/frame";
import { Link } from "@tanstack/react-router";
import type { SourceResult } from "@shared/types";
import type { ReactNode } from "react";

import { relativeTime } from "@/lib/format";

import { BrandIcon, type BrandIconName } from "./brand-icon";

/** A Frame for one store source, with its own not-configured / error / empty states. */
export function SourceFrame<T>({
  icon,
  title,
  description,
  result,
  loading,
  empty,
  children,
}: {
  icon: BrandIconName;
  title: string;
  description: string;
  result: SourceResult<T> | undefined;
  loading: boolean;
  empty: string;
  children: (items: T[]) => ReactNode;
}) {
  return (
    <Frame className="mb-5">
      <FrameHeader className="py-3">
        <FrameTitle className="flex items-center gap-2 text-base">
          <BrandIcon icon={icon} />
          {title}
        </FrameTitle>
        <FrameDescription>{description}</FrameDescription>
      </FrameHeader>
      <FramePanel className="p-0">
        {loading && !result && <div className="px-5 py-4 text-muted-foreground text-sm">Asking the store…</div>}
        {result?.error === "not-configured" && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
            <span className="text-muted-foreground">No credential yet for this source.</span>
            <Link to="/settings" className={buttonVariants({ variant: "outline", size: "sm" })}>
              Add it in Settings
            </Link>
          </div>
        )}
        {result && result.error && result.error !== "not-configured" && <div className="px-5 py-4 text-destructive text-sm">{result.error}</div>}
        {result?.ok && result.note && (
          <div className="border-b px-5 py-2 text-warning text-xs">
            {result.note}
            {result.asOf && ` (read ${relativeTime(result.asOf)})`}
          </div>
        )}
        {result?.ok && result.items.length === 0 && <div className="px-5 py-4 text-muted-foreground text-sm">{empty}</div>}
        {result?.ok && result.items.length > 0 && children(result.items)}
      </FramePanel>
    </Frame>
  );
}
