/** What the library holds: its sources and counts, a field's real values, and its playlists and collections. */
import { Clapperboard, Film, Library, ListVideo, Tv } from "lucide-react";
import type { ReactNode } from "react";

import { type CollectionsCard, fieldLabel, type LibraryCard, plural, type ValuesCard } from "./model";
import { CardHeader, CardSection, Expandable, Pill } from "./parts";

const Stat = ({ icon, label, value }: { icon: ReactNode; label: string; value: number }) => (
  <div className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3">
    <span className="text-muted-foreground flex items-center gap-1.5 text-xs [&_svg]:size-3.5">
      {icon}
      {label}
    </span>
    <span className="text-base font-medium tabular-nums">{value.toLocaleString("en-US")}</span>
  </div>
);

export function LibraryCard({ card }: { card: LibraryCard }) {
  return (
    <div className="divide-y">
      {card.sources.map((source, i) => (
        <section key={source.id ?? i}>
          {source.name ? <CardHeader media={<Library />} title={source.name} detail={source.libraries.length ? `${source.libraries.length} ${source.libraries.length === 1 ? "library" : "libraries"}` : "Media source"} /> : null}
          <div className="bg-border-light border-border-light grid grid-cols-3 gap-px not-first:border-t">
            <Stat icon={<Film />} label="Movies" value={source.counts.movies} />
            <Stat icon={<Tv />} label="Shows" value={source.counts.shows} />
            <Stat icon={<Clapperboard />} label="Episodes" value={source.counts.episodes} />
          </div>
          {source.libraries.length ? (
            <CardSection className="flex flex-wrap gap-1.5 border-t">
              {source.libraries.map((library) => (
                <Pill key={library.name}>
                  {library.type === "show" ? <Tv /> : <Film />}
                  {library.name}
                </Pill>
              ))}
            </CardSection>
          ) : null}
        </section>
      ))}
    </div>
  );
}

export function ValuesCard({ card }: { card: ValuesCard }) {
  return (
    <>
      <CardSection className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">{fieldLabel(card.field)}</h4>
        <span className="text-muted-foreground text-xs tabular-nums">{plural(card.values.length + card.more, "value")}</span>
      </CardSection>
      <CardSection>
        <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {card.values.map((value) => (
            <li key={value} className="bg-muted max-w-full truncate rounded-sm px-1.5 py-0.5 text-xs">
              {value}
            </li>
          ))}
          {card.more > 0 ? <li className="text-muted-foreground px-1 py-0.5 text-xs">{`and ${card.more.toLocaleString("en-US")} more`}</li> : null}
        </ul>
      </CardSection>
    </>
  );
}

export function CollectionsCard({ card }: { card: CollectionsCard }) {
  const playlists = card.of === "playlists";
  return (
    <>
      <CardSection className="flex items-baseline justify-between gap-3">
        <h4 className="font-medium">{playlists ? "Playlists" : "Collections"}</h4>
        <span className="text-muted-foreground text-xs tabular-nums">{plural(card.rows.length, playlists ? "playlist" : "collection")}</span>
      </CardSection>
      {card.rows.length ? (
        <div className="border-border-light border-t">
          <Expandable rows={card.rows} first={6} noun={playlists ? "playlists" : "collections"}>
            {(rows) => (
              <ul className="divide-border-light divide-y">
                {rows.map((row) => (
                  <li key={`${row.library ?? ""}:${row.key}`} className="flex min-h-10 min-w-0 items-center gap-2.5 px-3.5 py-1.5" data-testid="chat-card-row">
                    <ListVideo className="text-muted-foreground size-4 shrink-0" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{row.title}</span>
                      {row.library ? <span className="text-muted-foreground truncate text-xs">{row.library}</span> : null}
                    </span>
                    {row.smart ? <Pill>Smart</Pill> : null}
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{plural(row.count, "item")}</span>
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
