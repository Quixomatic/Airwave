/** What the assistant's cards are made of: the frame, a header that opens the record, labeled facts, and before → after. */
import { cn } from "@airwave/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { Change, Fact } from "./model";

/** The chat's card, as its confirmations: rounded, floating a little over the panel. */
export const CARD_FRAME = "bg-card text-card-foreground overflow-hidden rounded-xl border text-sm shadow-(--shadow-light)";
/** Coming in: a short fade and rise. */
export const CARD_ENTER = "animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none";

/** A band of the card, with a hairline above it unless it is the first. */
export function CardSection({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("border-border-light px-3.5 py-3 not-first:border-t", className)}>{children}</div>;
}

/** A small heading over a band's content. */
export function CardLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="text-muted-foreground mb-2 flex items-center justify-between gap-3 text-[11px] font-medium tracking-wide uppercase">
      <span>{children}</span>
      {aside ? <span className="font-normal tracking-normal normal-case">{aside}</span> : null}
    </div>
  );
}

/** Where a card's header or row leads, inside the admin. */
export type CardLink = { to: "/channels/$channelId"; params: { channelId: string } } | { to: "/packages/$packageId"; params: { packageId: string } } | { to: "/channels" } | { to: "/packages" };

/**
 * The first band: a picture or icon, the record's name with a line under it, and its status. With `link` the whole
 * band opens the record.
 */
export function CardHeader({ media, title, detail, aside, link }: { media?: ReactNode; title: ReactNode; detail?: ReactNode; aside?: ReactNode; link?: CardLink | null }) {
  const body = (
    <>
      {media ? <span className="text-muted-foreground flex shrink-0 [&_svg:not([class*='size-'])]:size-4">{media}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate font-medium", link && "decoration-border-strong underline decoration-1 underline-offset-4 group-hover/card-header:decoration-current")}>{title}</span>
        {detail ? <span className="text-muted-foreground truncate text-xs">{detail}</span> : null}
      </span>
      {aside ? <span className="flex shrink-0 items-center gap-1.5">{aside}</span> : null}
    </>
  );
  const className = "flex min-h-14 min-w-0 items-center gap-2.5 px-3.5 py-2.5";
  return link ? (
    <Link {...link} className={cn(className, "group/card-header hover:bg-muted/50 focus-visible:bg-muted/50 outline-none transition-colors duration-200")} data-testid="chat-card-link">
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Labels over values, two across. */
export function CardFacts({ items }: { items: Fact[] }) {
  if (items.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-muted-foreground text-xs">{item.label}</dt>
          <dd className="wrap-anywhere tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One line per field: the old value struck out, then the new one. */
export function Changes({ changes }: { changes: Change[] }) {
  return (
    <dl className="flex flex-col gap-2.5">
      {changes.map((change, i) => (
        <div key={`${change.label}:${i}`} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4">
          <dt className="text-muted-foreground wrap-anywhere">{change.label}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
            {change.from !== null ? (
              <>
                <span className="text-muted-foreground wrap-anywhere line-through">{change.from}</span>
                <ArrowRight aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
              </>
            ) : null}
            <span className="wrap-anywhere">{change.to}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A quiet pill: a mode, a count, a state. */
export function Pill({ tone = "muted", children }: { tone?: "muted" | "success" | "danger" | "info"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-[11px] leading-none font-medium whitespace-nowrap [&_svg]:size-3",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "success" && "bg-success/10 text-success-foreground",
        tone === "danger" && "bg-destructive/10 text-destructive-foreground",
        tone === "info" && "bg-info/10 text-info-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** Rows of which the first few show; a line under them opens the rest. */
export function Expandable<T>({ rows, first, noun, children }: { rows: T[]; first: number; noun: string; children: (rows: T[]) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const folded = rows.length > first + 1 && !open;
  return (
    <>
      {children(folded ? rows.slice(0, first) : rows)}
      {rows.length > first + 1 ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="border-border-light text-muted-foreground hover:text-foreground hover:bg-muted/50 flex w-full items-center justify-between gap-2 border-t px-3.5 py-2 text-left text-xs outline-none transition-colors duration-200 focus-visible:bg-muted/50"
        >
          {open ? "Show fewer" : `Show all ${rows.length.toLocaleString("en-US")} ${noun}`}
          <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </button>
      ) : null}
    </>
  );
}
