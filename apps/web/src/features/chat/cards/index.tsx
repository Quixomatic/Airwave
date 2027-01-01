/**
 * The assistant's rich cards, from tool parts: a finished call's record, a write while it is carried out, and the one
 * a confirmation is about (`tool-approval.tsx`). What is in a card is read from the call (./model.ts); a call this
 * version can't read draws nothing, and the transcript keeps its plain row.
 */
import { type ChatPart, toolStatusOf } from "@airwave/ui/lib/chat-transcript";
import { cn } from "@airwave/ui/lib/utils";
import type { ReactNode } from "react";

import { toolMeta } from "../tool-meta";
import { ChannelCard, ChannelsCard, PackageCard, PackagesCard, ResultCard } from "./channel";
import { CollectionsCard, LibraryCard, ValuesCard } from "./library";
import { EpisodesCard, ItemsCard, MediaCard } from "./media";
import { type AssistantCard, cardOf, type Lookups } from "./model";
import { CARD_ENTER, CARD_FRAME } from "./parts";
import { CardSkeleton } from "./skeletons";

/** Every kind of card; a new one in the model is a type error here. `pending`: the write hasn't happened (yet). */
const BODIES: { [Kind in AssistantCard["kind"]]: (card: Extract<AssistantCard, { kind: Kind }>, pending: boolean) => ReactNode } = {
  media: (card) => <MediaCard card={card} />,
  channel: (card, pending) => <ChannelCard card={card} pending={pending} />,
  channels: (card) => <ChannelsCard card={card} />,
  package: (card, pending) => <PackageCard card={card} pending={pending} />,
  packages: (card) => <PackagesCard card={card} />,
  library: (card) => <LibraryCard card={card} />,
  values: (card) => <ValuesCard card={card} />,
  collections: (card) => <CollectionsCard card={card} />,
  episodes: (card) => <EpisodesCard card={card} />,
  items: (card) => <ItemsCard card={card} />,
  result: (card, pending) => <ResultCard card={card} pending={pending} />,
};

export const CardBody = ({ card, pending = false }: { card: AssistantCard; pending?: boolean }) => (BODIES[card.kind] as (card: AssistantCard, pending: boolean) => ReactNode)(card, pending);

/** The card of a tool part as it stands: of its result once it has one, else of what it was called with. */
export const partCard = (part: ChatPart, name: string, looks: Lookups): AssistantCard | null => {
  const done = toolStatusOf(part) === "done";
  return cardOf(name, { input: part.input, output: part.output, done }, looks);
};

/** A call's card in the transcript: a placeholder (a write: what was confirmed, dimmed) while it runs, then the result. */
export function ToolCard({ part, name, status, looks }: { part: ChatPart; name: string; status: "running" | "done"; looks: Lookups }) {
  const card = partCard(part, name, looks);
  if (status === "done") {
    return card ? (
      <div className={cn(CARD_FRAME, CARD_ENTER)} data-testid="chat-card" data-kind={card.kind}>
        <CardBody card={card} />
      </div>
    ) : null;
  }
  return (
    <div className={cn(CARD_FRAME, card && "opacity-60")} data-testid="chat-card" data-kind={card?.kind}>
      {card ? <CardBody card={card} pending /> : <CardSkeleton kind={toolMeta(name).kind} />}
    </div>
  );
}
