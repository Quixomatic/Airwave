/** A filter as words: each condition a chip, joined by how its group combines them. */
import { cn } from "@airwave/ui/lib/utils";
import { Fragment } from "react";

import { fieldLabel, type FilterTree, opLabel } from "./model";

function Condition({ node }: { node: Extract<FilterTree, { type: "condition" }> }) {
  return (
    <span className="bg-muted inline-flex max-w-full items-baseline gap-1 rounded-sm px-1.5 py-0.5 text-xs">
      <span className="text-muted-foreground shrink-0">{fieldLabel(node.field)}</span>
      <span className="text-muted-foreground shrink-0">{opLabel(node.op)}</span>
      {node.value ? <span className="min-w-0 truncate font-medium">{node.value}</span> : null}
    </span>
  );
}

const Joiner = ({ combinator }: { combinator: "and" | "or" }) => <span className="text-muted-foreground text-[10px] font-medium tracking-wide uppercase">{combinator}</span>;

export function FilterSummary({ filter, nested = false }: { filter: FilterTree; nested?: boolean }) {
  if (filter.type === "condition") return <Condition node={filter} />;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1", nested && "border-border-strong rounded-md border border-dashed px-1 py-0.5")} data-testid={nested ? undefined : "chat-card-filter"}>
      {filter.children.map((child, i) => (
        <Fragment key={i}>
          {i > 0 ? <Joiner combinator={filter.combinator} /> : null}
          <FilterSummary filter={child} nested />
        </Fragment>
      ))}
    </span>
  );
}
