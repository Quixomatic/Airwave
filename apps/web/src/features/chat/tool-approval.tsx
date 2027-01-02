/**
 * A tool call that waits for the person (AI SDK `approval-requested`): what will happen, the record it is about as a
 * card (./cards), and two buttons. Nothing runs until the click. A tool this version doesn't know shows its title and
 * what it was called with.
 */
import { AiStar } from "@airwave/ui/components/ai-star";
import { Button } from "@airwave/ui/components/button";
import type { ChatPart } from "@airwave/ui/lib/chat-transcript";
import { cn } from "@airwave/ui/lib/utils";
import { TriangleAlert } from "lucide-react";

import { CardBody, partCard } from "./cards";
import { approvalWords, type Lookups } from "./cards/model";
import { CARD_ENTER, CARD_FRAME } from "./cards/parts";

export function ToolApproval({ part, name, title, looks, onAnswer }: { part: ChatPart; name: string; title: string; looks: Lookups; onAnswer: (id: string, approved: boolean) => void }) {
  const { approval } = part;
  if (!approval) return null;
  const words = approvalWords(name, part.input, looks);
  const preview = partCard(part, name, looks);
  const heading = words?.title ?? title;
  return (
    <div className={cn(CARD_FRAME, CARD_ENTER)} role="group" aria-label={heading} data-testid="chat-approval" data-tool={name}>
      <div className="flex items-start gap-2.5 p-3.5">
        {words?.danger ? <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" /> : <AiStar className="mt-0.5" />}
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-medium wrap-anywhere">{heading}</p>
          {preview ? null : <pre className="bg-muted max-h-48 overflow-auto rounded-sm p-2 font-mono text-[11px] wrap-anywhere whitespace-pre-wrap">{JSON.stringify(part.input, null, 2)}</pre>}
        </div>
      </div>
      {preview ? (
        <div className="border-t" data-testid="chat-approval-preview" data-kind={preview.kind}>
          <CardBody card={preview} pending />
        </div>
      ) : null}
      <div className={cn("flex flex-wrap justify-end gap-2 px-3.5 pb-3.5", preview && "border-t pt-3")}>
        <Button type="button" variant="ghost" size="sm" data-testid="chat-approval-deny" onClick={() => onAnswer(approval.id, false)}>
          Cancel
        </Button>
        <Button type="button" variant={words?.danger ? "destructive" : "default"} size="sm" data-testid="chat-approval-confirm" onClick={() => onAnswer(approval.id, true)}>
          {words?.confirm ?? "Confirm"}
        </Button>
      </div>
    </div>
  );
}
