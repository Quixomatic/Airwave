import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@airwave/ui/components/collapsible";
import { buttonVariants } from "@airwave/ui/components/button";
import { Link } from "@tanstack/react-router";
import { REPO_SLUG } from "@shared/targets";
import { ChevronDownIcon } from "lucide-react";

import { useChanges } from "@/hooks/queries";
import { shortSha } from "@/lib/format";

/** "What's new since the last build of these targets", from GitHub's compare API. */
export function ChangesCard({ runId }: { runId: number }) {
  const changes = useChanges(runId, true);
  if (!changes.data || changes.data.baseRunId === null) return null;
  const { baseRunId, baseSha, commits, total } = changes.data;
  return (
    <Collapsible className="mb-4 rounded-xl border px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CollapsibleTrigger className={buttonVariants({ variant: "ghost", size: "sm", className: "-ms-2 aria-expanded:bg-transparent" })}>
          <ChevronDownIcon aria-hidden className="size-4 transition-transform in-aria-expanded:rotate-180" />
          {total === 0 ? "No new commits since the previous build" : `${total} commit${total === 1 ? "" : "s"} since the previous build`}
        </CollapsibleTrigger>
        <span className="text-muted-foreground text-xs">
          compared with{" "}
          <Link to="/runs/$runId" params={{ runId: String(baseRunId) }} className="underline">
            run {baseRunId}
          </Link>{" "}
          at <span className="font-mono">{shortSha(baseSha ?? "")}</span>
        </span>
      </div>
      <CollapsiblePanel>
        <ul className="flex flex-col gap-1 py-2 text-sm">
          {commits.map((c) => (
            <li key={c.sha} className="flex gap-2">
              <a href={`https://github.com/${REPO_SLUG}/commit/${c.sha}`} target="_blank" rel="noreferrer" className="font-mono text-muted-foreground text-xs hover:underline">
                {shortSha(c.sha)}
              </a>
              <span className="min-w-0 truncate">{c.message}</span>
              {c.author && <span className="ms-auto shrink-0 text-muted-foreground text-xs">{c.author}</span>}
            </li>
          ))}
          {total > commits.length && <li className="text-muted-foreground text-xs">…and {total - commits.length} older</li>}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}
