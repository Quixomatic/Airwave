/** A channel or a package as a card, and the rows that list them. */
import { AccentIconTile } from "@airwave/ui/components/accent-icon-tile";
import { cn } from "@airwave/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Blocks, Filter, Hand, ListVideo, Sparkles, Tv } from "lucide-react";
import type { ReactNode } from "react";

import { resolveTile } from "@/features/icons/app-icon";

import { FilterSummary } from "./filter";
import { ItemRows } from "./media";
import { type ChannelCard as Channel, type ChannelRow, type ChannelsCard, type Mode, type Outcome, type PackageCard as Package, type PackagesCard, plural, type ResultCard as Result } from "./model";
import { CardFacts, CardHeader, CardLabel, CardSection, Changes, Expandable, Pill } from "./parts";

const MODES: Record<Mode, { label: string; icon: ReactNode }> = {
  filter: { label: "Filter", icon: <Filter /> },
  membership: { label: "Playlists & collections", icon: <ListVideo /> },
  manual: { label: "Hand-picked", icon: <Hand /> },
};
const ModePill = ({ mode }: { mode: Mode }) => (
  <Pill>
    {MODES[mode].icon}
    {MODES[mode].label}
  </Pill>
);
const AiPill = () => (
  <Pill tone="info">
    <Sparkles />
    AI
  </Pill>
);

/** How a write to the record stands: proposed or under way (`pending`), or done. */
function OutcomePill({ outcome, pending }: { outcome: Outcome; pending: boolean }) {
  if (outcome === "delete") return <Pill tone="danger">{pending ? "Will be deleted" : "Deleted"}</Pill>;
  if (pending) return null;
  return <Pill tone="success">{outcome === "create" ? "Created" : "Updated"}</Pill>;
}

export function ChannelCard({ card, pending = false }: { card: Channel; pending?: boolean }) {
  const tile = resolveTile({ icon: card.icon, tint: card.tint, inheritedIcon: card.packageIcon, inheritedTint: card.packageTint, defaultIcon: Tv });
  const gone = card.outcome === "delete";
  // A channel the app can't name (its list hasn't loaded, or it is gone) is told apart by its id.
  const detail = [card.number !== null ? `Channel ${card.number}` : null, card.enabled === false ? "Inactive" : null, card.name === null && card.id ? `ID ${card.id}` : null].filter(Boolean).join(" · ");
  return (
    <>
      <CardHeader
        media={<AccentIconTile icon={tile.Icon} tint={tile.tint} size="lg" />}
        title={<span className={cn(gone && !pending && "line-through")}>{card.name ?? "Channel"}</span>}
        detail={detail || null}
        link={card.id && !gone && !(pending && card.outcome === "create") ? { to: "/channels/$channelId", params: { channelId: card.id } } : null}
        aside={
          <>
            {card.outcome ? <OutcomePill outcome={card.outcome} pending={pending} /> : null}
            {card.mode && !gone ? <ModePill mode={card.mode} /> : null}
            {card.aiGenerated && !card.outcome ? <AiPill /> : null}
          </>
        }
      />
      {card.description && !gone ? <CardSection className="text-muted-foreground leading-relaxed">{card.description}</CardSection> : null}
      {card.changes.length ? (
        <CardSection>
          <Changes changes={card.changes} />
        </CardSection>
      ) : null}
      {card.facts.length ? (
        <CardSection>
          <CardFacts items={card.facts} />
        </CardSection>
      ) : null}
      {card.filter ? (
        <CardSection>
          <CardLabel>{card.outcome === "update" ? "New filter" : "Filter"}</CardLabel>
          <FilterSummary filter={card.filter} />
        </CardSection>
      ) : null}
      {card.sources.length ? (
        <CardSection>
          <CardLabel>Sources</CardLabel>
          <ul className="flex flex-wrap gap-1.5">
            {card.sources.map((source) => (
              <li key={`${source.type}:${source.key}`} className="bg-muted inline-flex max-w-full items-baseline gap-1 rounded-sm px-1.5 py-0.5 text-xs">
                <span className="text-muted-foreground shrink-0">{source.type === "collection" ? "Collection" : "Playlist"}</span>
                <span className="min-w-0 truncate font-medium">{source.title ?? source.key}</span>
              </li>
            ))}
          </ul>
        </CardSection>
      ) : null}
      {card.itemCount !== null ? (
        <div className="border-border-light border-t">
          <div className="px-3.5 pt-3">
            <CardLabel aside={card.items.length && card.itemCount > card.items.length ? `First ${card.items.length}` : undefined}>{plural(card.itemCount, "hand-picked item")}</CardLabel>
          </div>
          {card.items.length ? <ItemRows rows={card.items} art={card.art} /> : null}
        </div>
      ) : null}
    </>
  );
}

function ChannelRows({ rows }: { rows: ChannelRow[] }) {
  return (
    <ul className="divide-border-light divide-y">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            to="/channels/$channelId"
            params={{ channelId: row.id }}
            className={cn("hover:bg-muted/50 focus-visible:bg-muted/50 flex min-h-10 min-w-0 items-center gap-2.5 px-3.5 py-1.5 outline-none transition-colors duration-200", !row.enabled && "opacity-55")}
            data-testid="chat-card-row"
          >
            <span className="text-muted-foreground w-7 shrink-0 text-xs tabular-nums">{row.number ?? ""}</span>
            <AccentIconTile icon={resolveTile({ icon: row.icon, tint: row.tint, defaultIcon: Tv }).Icon} tint={row.tint} size="md" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{row.name}</span>
              {row.packageName || !row.enabled ? <span className="text-muted-foreground truncate text-xs">{[row.packageName, row.enabled ? null : "Inactive"].filter(Boolean).join(" · ")}</span> : null}
            </span>
            {row.aiGenerated ? <AiPill /> : null}
            {row.mode && row.mode !== "filter" ? <ModePill mode={row.mode} /> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const ListHeader = ({ title, count, to }: { title: string; count: string; to: "/channels" | "/packages" }) => (
  <header className="flex items-baseline justify-between gap-4 px-3.5 pt-3 pb-2">
    <h4 className="font-medium">
      <Link to={to} className="decoration-border-strong rounded-sm underline decoration-1 underline-offset-4 outline-none hover:decoration-current focus-visible:decoration-current">
        {title}
      </Link>
    </h4>
    <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
  </header>
);

export function ChannelsCard({ card }: { card: ChannelsCard }) {
  return (
    <>
      <ListHeader title="Channels" count={plural(card.rows.length, "channel")} to="/channels" />
      {card.rows.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.rows} first={6} noun="channels">
            {(rows) => <ChannelRows rows={rows} />}
          </Expandable>
        </div>
      ) : null}
    </>
  );
}

export function PackageCard({ card, pending = false }: { card: Package; pending?: boolean }) {
  const tile = resolveTile({ icon: card.icon, tint: card.tint, defaultIcon: Blocks });
  const gone = card.outcome === "delete";
  return (
    <>
      <CardHeader
        media={<AccentIconTile icon={tile.Icon} tint={tile.tint} size="lg" />}
        title={<span className={cn(gone && !pending && "line-through")}>{card.name ?? "Package"}</span>}
        detail={card.name === null && card.id ? `ID ${card.id}` : card.channelCount !== null ? plural(card.channelCount, "channel") : "Package"}
        link={card.id && !gone ? { to: "/packages/$packageId", params: { packageId: card.id } } : null}
        aside={
          <>
            {card.outcome ? <OutcomePill outcome={card.outcome} pending={pending} /> : null}
            {card.aiGenerated && !card.outcome ? <AiPill /> : null}
          </>
        }
      />
      {card.description && !gone ? <CardSection className="text-muted-foreground leading-relaxed">{card.description}</CardSection> : null}
      {gone && pending && card.channelCount ? <CardSection className="text-muted-foreground">Its {plural(card.channelCount, "channel")} will be kept, without a package.</CardSection> : null}
      {card.changes.length ? (
        <CardSection>
          <Changes changes={card.changes} />
        </CardSection>
      ) : null}
      {card.channels.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.channels} first={5} noun="channels">
            {(rows) => <ChannelRows rows={rows} />}
          </Expandable>
        </div>
      ) : null}
    </>
  );
}

export function PackagesCard({ card }: { card: PackagesCard }) {
  return (
    <>
      <ListHeader title="Packages" count={plural(card.rows.length, "package")} to="/packages" />
      {card.rows.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.rows} first={6} noun="packages">
            {(rows) => (
              <ul className="divide-border-light divide-y">
                {rows.map((row) => (
                  <li key={row.id}>
                    <Link
                      to="/packages/$packageId"
                      params={{ packageId: row.id }}
                      className="hover:bg-muted/50 focus-visible:bg-muted/50 flex min-h-10 min-w-0 items-center gap-2.5 px-3.5 py-1.5 outline-none transition-colors duration-200"
                      data-testid="chat-card-row"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{row.name}</span>
                        {row.description ? <span className="text-muted-foreground truncate text-xs">{row.description}</span> : null}
                      </span>
                      {row.aiGenerated ? <AiPill /> : null}
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{plural(row.channelCount, "channel")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Expandable>
        </div>
      ) : null}
    </>
  );
}

/** A write to several records at once: what it is about, what changes, and the channels it touches. */
export function ResultCard({ card, pending = false }: { card: Result; pending?: boolean }) {
  return (
    <>
      <CardSection className="flex items-center justify-between gap-3">
        <h4 className="min-w-0 truncate font-medium">{card.title}</h4>
        {pending ? null : <Pill tone={card.tone === "danger" ? "danger" : "success"}>{card.tone === "danger" ? "Deleted" : "Updated"}</Pill>}
      </CardSection>
      {card.changes.length ? (
        <CardSection>
          <Changes changes={card.changes} />
        </CardSection>
      ) : null}
      {card.facts.length ? (
        <CardSection>
          <CardFacts items={card.facts} />
        </CardSection>
      ) : null}
      {card.rows.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.rows} first={4} noun="channels">
            {(rows) => <ChannelRows rows={rows} />}
          </Expandable>
        </div>
      ) : null}
    </>
  );
}
