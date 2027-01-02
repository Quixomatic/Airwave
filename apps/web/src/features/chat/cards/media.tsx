/** Titles a preview or search found: the numbers, the filter that found them, and their posters. */
import { cn } from "@airwave/ui/lib/utils";
import { Clapperboard, FilterX, Tv } from "lucide-react";
import { useState } from "react";

import { channelImg, sourceImg } from "@/lib/img";

import { FilterSummary } from "./filter";
import { type Art, type EpisodesCard, type ItemRow, type ItemsCard, type MediaCard as Card, type MediaTile, plural } from "./model";
import { CardLabel, CardSection, Expandable } from "./parts";

export const artUrl = (art: Art, path: string | null, width: number): string | null =>
  art.channelId ? channelImg(art.channelId, path, width) : art.sourceId ? sourceImg(art.sourceId, path, width) : null;

/** Artwork that fades in once it has loaded, over the icon shown when there is none (or it fails). */
function Artwork({ src, show, className }: { src: string | null; show: boolean; className?: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const Icon = show ? Tv : Clapperboard;
  return (
    <span className={cn("bg-muted relative block overflow-hidden", className)}>
      <span className="text-muted-foreground/40 absolute inset-0 flex items-center justify-center">
        <Icon className="size-1/3 max-h-6 max-w-6" />
      </span>
      {src && state !== "failed" ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onLoad={() => setState("loaded")}
          onError={() => setState("failed")}
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300", state === "loaded" ? "opacity-100" : "opacity-0")}
        />
      ) : null}
    </span>
  );
}

function Tile({ tile, art }: { tile: MediaTile; art: Art }) {
  return (
    <li className="flex min-w-0 flex-col gap-1" data-testid="chat-card-tile">
      <span className="relative">
        <Artwork src={artUrl(art, tile.thumb, 240)} show={tile.show} className="aspect-[2/3] rounded-md border" />
        {tile.badge ? <span className="bg-background/85 text-foreground absolute right-1 bottom-1 rounded-sm px-1 text-[10px] font-medium tabular-nums backdrop-blur-sm">{tile.badge}</span> : null}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-xs font-medium" title={tile.title}>
          {tile.title}
        </span>
        {tile.detail ? <span className="text-muted-foreground block truncate text-[10px]">{tile.detail}</span> : null}
      </span>
    </li>
  );
}

/** Two rows of posters at the panel's width; the rest opens. */
const FIRST_TILES = 8;

export function MediaCard({ card }: { card: Card }) {
  const [open, setOpen] = useState(false);
  const tiles = open ? card.tiles : card.tiles.slice(0, FIRST_TILES);
  const hidden = card.tiles.length - tiles.length;
  const empty = card.totalItems === 0;
  return (
    <>
      <CardSection className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h4 className="min-w-0 truncate font-medium">{card.heading}</h4>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums" data-testid="chat-card-total">
            {plural(card.totalItems, "item")}
          </span>
        </div>
        {card.filter ? <FilterSummary filter={card.filter} /> : null}
        {empty ? null : (
          <p className="text-muted-foreground text-xs tabular-nums">{[card.showCount > 0 ? plural(card.showCount, "show") : null, card.movieCount > 0 ? plural(card.movieCount, "movie") : null].filter(Boolean).join(" · ")}</p>
        )}
      </CardSection>
      {empty ? (
        <CardSection className="text-muted-foreground flex items-center gap-2.5">
          <FilterX className="size-4 shrink-0" />
          Nothing in the library matches.
        </CardSection>
      ) : card.tiles.length ? (
        <CardSection>
          <ul className="grid grid-cols-4 gap-2 @min-[520px]/chat:grid-cols-6">
            {tiles.map((tile) => (
              <Tile key={tile.key} tile={tile} art={card.art} />
            ))}
          </ul>
          {hidden > 0 || card.more > 0 || open ? (
            <div className="text-muted-foreground mt-2.5 flex items-center justify-between gap-3 text-xs">
              <span>{!open && hidden > 0 ? `And ${(hidden + card.more).toLocaleString("en-US")} more` : card.more > 0 ? `And ${card.more.toLocaleString("en-US")} more` : ""}</span>
              {card.tiles.length > FIRST_TILES ? (
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="hover:text-foreground rounded-sm underline decoration-1 underline-offset-4 outline-none focus-visible:text-foreground">
                  {open ? "Show fewer" : "Show more"}
                </button>
              ) : null}
            </div>
          ) : null}
        </CardSection>
      ) : null}
    </>
  );
}

/** Hand-picked members as rows: a small picture, the title, and where it belongs. */
export function ItemRows({ rows, art }: { rows: ItemRow[]; art: Art }) {
  return (
    <ul className="divide-border-light divide-y">
      {rows.map((row) => (
        <li key={row.key} className={cn("flex min-h-11 min-w-0 items-center gap-2.5 px-3.5 py-1.5", !row.available && "opacity-50")} data-testid="chat-card-row">
          <Artwork src={artUrl(art, row.thumb, 120)} show={false} className="size-8 shrink-0 rounded-sm border" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{row.title}</span>
            {row.detail || !row.available ? <span className="text-muted-foreground truncate text-xs">{[row.detail, row.available ? null : "Unavailable"].filter(Boolean).join(" · ")}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ItemsCard({ card }: { card: ItemsCard }) {
  return (
    <>
      <CardSection className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">Hand-picked items</h4>
        <span className="text-muted-foreground text-xs tabular-nums">{plural(card.count, "item")}</span>
      </CardSection>
      {card.rows.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.rows} first={5} noun="items">
            {(rows) => <ItemRows rows={rows} art={card.art} />}
          </Expandable>
        </div>
      ) : null}
      {card.more > 0 ? <CardSection className="text-muted-foreground py-2 text-xs">{`And ${card.more.toLocaleString("en-US")} more`}</CardSection> : null}
    </>
  );
}

export function EpisodesCard({ card }: { card: EpisodesCard }) {
  const total = card.seasons.reduce((n, s) => n + s.episodes.length, 0);
  return (
    <>
      <CardSection className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">Episodes</h4>
        <span className="text-muted-foreground text-xs tabular-nums">
          {plural(card.seasons.length, "season")} · {plural(total, "episode")}
        </span>
      </CardSection>
      <Expandable rows={card.seasons} first={3} noun="seasons">
        {(seasons) =>
          seasons.map((season) => (
            <CardSection key={season.season} className="border-t">
              <CardLabel aside={plural(season.episodes.length, "episode")}>{season.season === 0 ? "Specials" : `Season ${season.season}`}</CardLabel>
              <p className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
                {season.episodes.map((e) => (e.episode !== null ? `${e.episode}. ${e.title}` : e.title)).join(" · ")}
              </p>
            </CardSection>
          ))
        }
      </Expandable>
    </>
  );
}
