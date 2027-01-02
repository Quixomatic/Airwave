/** A card's shape while its tool runs, so the result lands where the placeholder was. */
import { Skeleton } from "@airwave/ui/components/skeleton";
import { cn } from "@airwave/ui/lib/utils";
import type { ReactNode } from "react";

import type { CardKind } from "./model";
import { CardSection } from "./parts";

const Bar = ({ className }: { className?: string }) => <Skeleton className={cn("h-3 rounded-sm", className)} />;

const Header = ({ status = true }: { status?: boolean }) => (
  <div className="flex min-h-14 items-center gap-2.5 px-3.5 py-2.5">
    <Skeleton className="size-7 shrink-0 rounded-md" />
    <span className="flex flex-1 flex-col gap-1.5">
      <Bar className="w-2/5" />
      <Bar className="w-1/4" />
    </span>
    {status ? <Bar className="h-5 w-16" /> : null}
  </div>
);
const Title = () => (
  <CardSection className="flex items-center justify-between gap-3">
    <Bar className="w-28" />
    <Bar className="w-14" />
  </CardSection>
);
const Rows = ({ count }: { count: number }) => (
  <div className="border-border-light divide-border-light divide-y border-t">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="flex min-h-10 items-center gap-2.5 px-3.5 py-1.5">
        <Bar className="w-5" />
        <Bar className={i % 2 ? "w-2/5" : "w-3/5"} />
        <span className="flex-1" />
        <Bar className="w-12" />
      </div>
    ))}
  </div>
);
const Chips = ({ widths }: { widths: string[] }) => (
  <span className="flex flex-wrap gap-1.5">
    {widths.map((width, i) => (
      <Bar key={i} className={cn("h-5", width)} />
    ))}
  </span>
);

const SHAPES: Record<CardKind, () => ReactNode> = {
  media: () => (
    <>
      <CardSection className="flex flex-col gap-2.5">
        <span className="flex items-center justify-between gap-3">
          <Bar className="w-28" />
          <Bar className="w-14" />
        </span>
        <Chips widths={["w-28", "w-20"]} />
      </CardSection>
      <CardSection>
        <div className="grid grid-cols-4 gap-2 @min-[520px]/chat:grid-cols-6">
          {Array.from({ length: 4 }, (_, i) => (
            <span key={i} className="flex flex-col gap-1.5">
              <Skeleton className="aspect-[2/3] rounded-md" />
              <Bar className="w-4/5" />
            </span>
          ))}
        </div>
      </CardSection>
    </>
  ),
  channel: () => (
    <>
      <Header />
      <CardSection className="grid grid-cols-2 gap-3">
        <Bar className="w-20" />
        <Bar className="w-24" />
      </CardSection>
      <CardSection>
        <Chips widths={["w-32", "w-24", "w-20"]} />
      </CardSection>
    </>
  ),
  channels: () => (
    <>
      <Title />
      <Rows count={4} />
    </>
  ),
  package: () => (
    <>
      <Header />
      <Rows count={3} />
    </>
  ),
  packages: () => (
    <>
      <Title />
      <Rows count={3} />
    </>
  ),
  library: () => (
    <>
      <Header status={false} />
      <div className="bg-border-light border-border-light grid grid-cols-3 gap-px border-t">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="bg-card flex flex-col gap-2 px-3.5 py-3">
            <Bar className="w-14" />
            <Skeleton className="h-5 w-16 rounded-sm" />
          </div>
        ))}
      </div>
    </>
  ),
  values: () => (
    <>
      <Title />
      <CardSection>
        <Chips widths={["w-16", "w-24", "w-14", "w-20", "w-28", "w-16"]} />
      </CardSection>
    </>
  ),
  collections: () => (
    <>
      <Title />
      <Rows count={3} />
    </>
  ),
  episodes: () => (
    <>
      <Title />
      <CardSection className="flex flex-col gap-2">
        <Bar className="w-20" />
        <Bar className="w-full" />
      </CardSection>
    </>
  ),
  items: () => (
    <>
      <Title />
      <Rows count={3} />
    </>
  ),
  result: () => (
    <>
      <Title />
      <CardSection className="flex flex-col gap-2.5">
        <Bar className="w-3/5" />
        <Bar className="w-2/5" />
      </CardSection>
    </>
  ),
};

export const CardSkeleton = ({ kind }: { kind: CardKind }) => <div data-testid="chat-card-skeleton">{SHAPES[kind]()}</div>;
