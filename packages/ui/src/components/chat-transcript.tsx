import { BanIcon, BrainIcon, ChevronRightIcon, CircleAlertIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "@airwave/ui/components/button";
import {
  blocksOf,
  type CardRules,
  type ChatMessage,
  type ChatPart,
  type ChatRunStatus,
  endedItems,
  formatSeconds,
  isWaiting,
  type Row,
  rowsOf,
  type ToolStatus,
  type WorkItem,
} from "@airwave/ui/lib/chat-transcript";
import { cn } from "@airwave/ui/lib/utils";

/** Every word the transcript shows of its own. A tool's words come from `describeTool`. */
export const CHAT_WORDS = {
  thinking: "Thinking",
  thought: "Thought",
  thoughtFor: (duration: string) => `Thought for ${duration}`,
  working: "Working",
  workingFor: (duration: string) => `Working for ${duration}`,
  worked: "Worked",
  workedFor: (duration: string) => `Worked for ${duration}`,
  status: { running: "Running", approval: "Pending", done: "Completed", error: "Error", denied: "Canceled" } satisfies Record<ToolStatus, string>,
  parameters: "Parameters",
  result: "Result",
  error: "Error",
};

export interface ChatTranscriptProps {
  /** The AI SDK's messages (an `UIMessage[]` fits). */
  messages: readonly ChatMessage[];
  status: ChatRunStatus;
  /** A tool's title and icon by its name. */
  describeTool: (name: string) => { title: string; icon: LucideIcon };
  /** Draws Markdown: the assistant's text, and a thought when it is opened. */
  renderText: (text: string) => ReactNode;
  /** The card for a tool call that waits for the person's answer. */
  renderApproval: (part: ChatPart, name: string) => ReactNode;
  /** The app's cards: when a tool's shows, and how it looks while it runs ("running") and with its result. */
  cards?: Omit<CardRules, "live"> & { render: (part: ChatPart, name: string, status: "running" | "done") => ReactNode };
  className?: string;
}

/** When each piece of work was first seen on this screen, and when it settled. `live`: seen while it went on. */
interface Clock {
  now: number;
  mark: (key: string, settled: boolean, watching: boolean) => { start: number; end: number | null; live: boolean };
}

function useClock(busy: boolean): Clock {
  const seen = useRef(new Map<string, { start: number; end: number | null; live: boolean }>());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  return {
    now,
    mark: (key, settled, watching) => {
      let entry = seen.current.get(key);
      if (!entry) {
        const at = Date.now();
        entry = { start: at, end: settled ? at : null, live: watching || !settled };
        seen.current.set(key, entry);
      } else if (settled) entry.end ??= Date.now();
      return entry;
    },
  };
}

/**
 * A chat's messages : the person's in bubbles, the assistant's text plain, and between them what it
 * did, under one line ("Working for 8s", then "Worked for 12s", folded; open it for each step). Thoughts open to their
 * text, tool calls to their parameters and result. A call that needs the person's answer is a card of its own.
 */
export function ChatTranscript({ messages, status, describeTool, renderText, renderApproval, cards, className }: ChatTranscriptProps) {
  const busy = status === "submitted" || status === "streaming";
  const clock = useClock(busy);
  return (
    <div data-slot="chat-transcript" className={cn("flex flex-col gap-5 text-sm", className)}>
      {messages.map((message, m) => {
        if (message.role === "user") return <UserMessage key={message.id} message={message} />;
        const last = m === messages.length - 1;
        const live = busy && last;
        const blocks = blocksOf(message, last, cards && { timing: cards.timing, has: cards.has, slot: cards.slot, live });
        const working = blocks.findLastIndex((block) => block.kind !== "card");
        return (
          <div key={message.id} data-slot="chat-assistant" className="flex min-w-0 flex-col gap-3">
            {blocks.map((block, b) =>
              block.kind === "text" ? (
                <div key={block.key} className="min-w-0 leading-relaxed">
                  {renderText(block.text)}
                </div>
              ) : block.kind === "approval" ? (
                <div key={block.key}>{renderApproval(block.part, block.name)}</div>
              ) : block.kind === "card" ? (
                <div key={block.key} data-slot="chat-card" data-tool={block.name} data-status={block.status} aria-busy={block.status === "running"}>
                  {cards?.render(block.part, block.name, block.status)}
                </div>
              ) : block.kind === "answered" ? (
                <ToolRow
                  key={block.key}
                  row={{ kind: "tools", key: block.key, name: block.name, status: block.status, parts: [block.part] }}
                  clock={clock}
                  live={false}
                  describeTool={describeTool}
                />
              ) : (
                <WorkGroup
                  key={block.key}
                  items={live ? block.items : endedItems(block.items)}
                  live={live && b === working}
                  clock={clock}
                  describeTool={describeTool}
                  renderText={renderText}
                />
              ),
            )}
          </div>
        );
      })}
      {isWaiting(messages, status) ? (
        <div data-testid="chat-loader">
          <WorkLine icon={BrainIcon} label={CHAT_WORDS.thinking} spoken={CHAT_WORDS.thinking} active />
        </div>
      ) : null}
    </div>
  );
}

function UserMessage({ message }: { message: ChatMessage }) {
  const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  if (!text.trim()) return null;
  return (
    <div data-slot="chat-user" className="flex justify-end">
      <div className="bg-muted text-foreground max-w-[85%] rounded-[12px] px-3.5 py-2 leading-relaxed wrap-anywhere whitespace-pre-wrap">{text}</div>
    </div>
  );
}

const isSettled = (item: WorkItem) => (item.kind === "tool" ? item.status !== "running" : !item.streaming);

type RowProps = Pick<ChatTranscriptProps, "describeTool" | "renderText"> & {
  clock: Clock;
  live: boolean;
};

function WorkGroup({ items, live, clock, describeTool, renderText }: RowProps & { items: WorkItem[] }) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const times = items.map((item) => clock.mark(item.key, isSettled(item), live));
  const working = live || items.some((item) => !isSettled(item));
  const open = toggled ?? working;
  const start = Math.min(...times.map((t) => t.start));
  const end = working ? clock.now : Math.max(...times.map((t) => t.end ?? clock.now));
  // Work first seen when it was over (a conversation from the history) has no time.
  const ms = times.some((t) => t.live) ? end - start : 0;
  const failed = !working && items.some((item) => item.kind === "tool" && item.status === "error");
  const label = working ? CHAT_WORDS.workingFor(formatSeconds(end - start)) : ms ? CHAT_WORDS.workedFor(formatSeconds(ms)) : CHAT_WORDS.worked;
  return (
    <div className="flex min-w-0 flex-col" data-slot="chat-work" data-open={open}>
      <WorkLine
        label={label}
        spoken={working ? CHAT_WORDS.working : undefined}
        active={working}
        failed={failed}
        trailing={working ? <DotsSpinner /> : null}
        expanded={open}
        onToggle={() => setToggled(!open)}
        rule={open}
      />
      {open ? (
        <div className="flex min-w-0 flex-col pt-0.5">
          {rowsOf(items).map((row) =>
            row.kind === "thought" ? (
              <ThoughtRow key={row.key} item={row} clock={clock} live={live} renderText={renderText} />
            ) : (
              <ToolRow key={row.key} row={row} clock={clock} live={live} describeTool={describeTool} />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

function ThoughtRow({ item, clock, live, renderText }: Pick<RowProps, "clock" | "live" | "renderText"> & { item: Extract<WorkItem, { kind: "thought" }> }) {
  const [open, setOpen] = useState(false);
  const time = clock.mark(item.key, !item.streaming, live);
  const ms = time.live && time.end !== null && time.end - time.start >= 500 ? time.end - time.start : null;
  const label = item.streaming ? CHAT_WORDS.thinking : ms !== null ? CHAT_WORDS.thoughtFor(formatSeconds(ms)) : CHAT_WORDS.thought;
  const readable = item.text.length > 0;
  return (
    <div className="flex min-w-0 flex-col" data-slot="chat-thought">
      <WorkLine icon={BrainIcon} label={label} active={item.streaming} expanded={readable ? open : undefined} onToggle={readable ? () => setOpen(!open) : undefined} />
      {open && readable ? <Opened className="text-muted-foreground max-h-80 overflow-y-auto text-[0.8125rem] leading-relaxed">{renderText(item.text)}</Opened> : null}
    </div>
  );
}

function ToolRow({ row, clock, live, describeTool }: Omit<RowProps, "renderText"> & { row: Extract<Row, { kind: "tools" }> }) {
  const [open, setOpen] = useState(false);
  const { parts, status } = row;
  const { title, icon } = describeTool(row.name);
  const running = status === "running";
  const times = parts.map((part) => clock.mark(part.toolCallId ?? row.key, !running, live));
  const ms = (running ? clock.now : Math.max(...times.map((t) => t.end ?? clock.now))) - Math.min(...times.map((t) => t.start));
  // An answered card's row says how it stands; the time it took the person to click means nothing.
  const answered = status === "denied" || status === "approval";
  const timed = !answered && times.some((t) => t.live) && ms >= (running ? 1000 : 500);
  return (
    <div className="flex min-w-0 flex-col" data-testid="chat-tool" data-tool={row.name} data-status={status}>
      <WorkLine
        icon={status === "error" ? CircleAlertIcon : status === "denied" ? BanIcon : icon}
        label={title}
        title={CHAT_WORDS.status[status]}
        active={running}
        failed={status === "error"}
        trailing={
          <>
            {answered ? <span className="text-muted-foreground shrink-0">{CHAT_WORDS.status[status]}</span> : null}
            {parts.length > 1 ? <span className="text-muted-foreground shrink-0 tabular-nums">×{parts.length}</span> : null}
            {timed ? (
              <span aria-hidden className="text-muted-foreground shrink-0 tabular-nums">
                {formatSeconds(ms, true)}
              </span>
            ) : null}
          </>
        }
        expanded={open}
        onToggle={() => setOpen(!open)}
      />
      {open ? (
        <Opened className="flex flex-col gap-2">
          {parts.map((part, i) => (
            <div key={part.toolCallId ?? i} className="flex flex-col gap-2">
              {part.input !== undefined ? <Details title={CHAT_WORDS.parameters} value={part.input} /> : null}
              {part.errorText || part.approval?.reason ? (
                <Details title={CHAT_WORDS.error} value={part.errorText || part.approval?.reason} failed />
              ) : part.output !== undefined ? (
                <Details title={CHAT_WORDS.result} value={part.output} failed={status === "error"} />
              ) : null}
            </div>
          ))}
        </Opened>
      ) : null}
    </div>
  );
}

/** What a row opens to, on a line under its icon. */
function Opened({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("ms-[9px] mb-1.5 border-s ps-[17px] pt-1", className)}>{children}</div>;
}

function Details({ title, value, failed = false }: { title: string; value: unknown; failed?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground mb-1 text-[11px] font-medium tracking-wide uppercase">{title}</p>
      <pre className={cn("bg-muted max-h-64 overflow-auto rounded-sm p-2 font-mono text-[11px] leading-snug wrap-anywhere whitespace-pre-wrap", failed && "text-destructive-foreground")}>
        {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/** Nine dots that light in turn, beside work that is going on. */
function DotsSpinner() {
  return (
    <span aria-hidden className="grid shrink-0 grid-cols-3 gap-[2px]">
      {[0, 1, 2, 7, 8, 3, 6, 5, 4].map((turn) => (
        <span key={turn} className="chat-dot bg-muted-foreground size-[2px]" style={{ animationDelay: `${turn * 110}ms` }} />
      ))}
    </span>
  );
}

/**
 * One line of work: an icon, what it is, maybe a time, and a chevron when it opens. `rule`: a line to the end (an open
 * group). `spoken`: what screen readers get instead of a label that changes every second.
 */
function WorkLine({
  icon: Icon,
  label,
  title,
  spoken,
  active = false,
  failed = false,
  trailing,
  expanded,
  onToggle,
  rule = false,
}: {
  icon?: LucideIcon;
  label: string;
  title?: string;
  spoken?: string | undefined;
  active?: boolean;
  failed?: boolean;
  trailing?: ReactNode;
  expanded?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  rule?: boolean;
}) {
  const color = failed ? "text-destructive-foreground" : "text-muted-foreground";
  const className = "group/work flex min-h-7 w-full min-w-0 items-center justify-start gap-2 rounded-sm text-left text-[0.8125rem] leading-snug font-normal";
  const body = (
    <>
      {Icon ? (
        <span className={cn("flex size-[18px] shrink-0 items-center justify-center", color)}>
          <Icon className="size-3.5" />
        </span>
      ) : null}
      <span className={cn("min-w-0 truncate transition-colors", color, onToggle && !failed && !active && "group-hover/work:text-foreground", active && "chat-shine")}>{label}</span>
      {trailing}
      {onToggle ? (
        <ChevronRightIcon
          className={cn(
            "text-muted-foreground size-3.5 opacity-0 transition-[opacity,rotate] group-hover/work:opacity-100 group-focus-visible/work:opacity-100 pointer-coarse:opacity-100",
            expanded && "rotate-90",
          )}
        />
      ) : null}
      {rule ? <span aria-hidden className="ms-1 h-px flex-1 border-t" /> : null}
    </>
  );
  return onToggle ? (
    <Button type="button" variant="ghost" title={title} aria-expanded={expanded} aria-label={spoken} onClick={onToggle} className={cn(className, "h-auto border-0 p-0 hover:bg-transparent aria-expanded:bg-transparent")}>
      {body}
    </Button>
  ) : (
    <div className={className} aria-label={spoken} role={spoken ? "status" : undefined}>
      {body}
    </div>
  );
}
