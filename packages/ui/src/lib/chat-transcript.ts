/**
 * A chat message's parts as what the transcript draws. The shapes are the AI SDK's UIMessage parts, written
 * structurally: this package has no `ai` dependency, and a `UIMessage` fits `ChatMessage`.
 */
export interface ChatPart {
  type: string;
  state?: string | undefined;
  text?: string | undefined;
  toolCallId?: string | undefined;
  toolName?: string | undefined;
  input?: unknown;
  output?: unknown;
  errorText?: string | undefined;
  preliminary?: boolean | undefined;
  approval?: { id: string; approved?: boolean | undefined; reason?: string | undefined } | undefined;
}
export interface ChatMessage {
  id: string;
  role: string;
  parts: readonly ChatPart[];
}
export type ChatRunStatus = "submitted" | "streaming" | "ready" | "error";

/**
 * "approval": waits for the person's answer. "denied": the person said no, or never answered. A call the server
 * refused (a denial with a reason) is an "error".
 */
export type ToolStatus = "running" | "approval" | "done" | "error" | "denied";

export type WorkItem =
  | { kind: "thought"; key: string; text: string; streaming: boolean }
  | { kind: "tool"; key: string; name: string; status: ToolStatus; part: ChatPart };

export type Block =
  | { kind: "text"; key: string; text: string; streaming: boolean }
  | { kind: "work"; key: string; items: WorkItem[] }
  | { kind: "approval"; key: string; name: string; part: ChatPart }
  | { kind: "answered"; key: string; name: string; status: "approval" | "denied"; part: ChatPart }
  | { kind: "card"; key: string; name: string; status: "running" | "done"; part: ChatPart };

/**
 * When a tool's card shows.
 * - "change": from the call on, to its result (a write).
 * - "latest": while it runs and with its result, until a later call in the same turn fills the same `slot`
 *   (a preview the assistant refines keeps only its newest card).
 * - "record": while it is looked up and with the answer, until the assistant goes on to another tool.
 * - "answer": only with the answer, as a listing is mostly a step to something else.
 * - "never": it has none.
 */
export type CardTiming = "change" | "latest" | "record" | "answer" | "never";

export interface CardRules {
  timing: (tool: string) => CardTiming;
  /** Whether a finished call has a card to draw. */
  has: (part: ChatPart, tool: string) => boolean;
  /** Calls that replace each other's "latest" card share a slot. The tool's name without one. */
  slot?: (tool: string) => string;
  /** The turn is still going on. */
  live: boolean;
}

export const isToolPart = (part: ChatPart): boolean => part.type === "dynamic-tool" || part.type.startsWith("tool-");

export const toolNameOf = (part: ChatPart): string => (part.type === "dynamic-tool" ? (part.toolName ?? "") : part.type.slice("tool-".length));

/** A call closed out without running (`{ ok: false }`: an approval that was never answered, healed by the server). */
const notApplied = (output: unknown): boolean => !!output && typeof output === "object" && (output as { ok?: unknown }).ok === false;

export function toolStatusOf(part: ChatPart): ToolStatus {
  switch (part.state) {
    case "output-available":
      return part.preliminary ? "running" : notApplied(part.output) ? "denied" : "done";
    case "output-error":
      return "error";
    case "output-denied":
      return part.approval?.reason ? "error" : "denied";
    case "approval-requested":
      return "approval";
    case "approval-responded":
      return part.approval?.approved === false ? "denied" : "running";
    default:
      return "running";
  }
}

/** "0.6s", "4s", "1m 05s". `fine`: tenths under a second. */
export function formatSeconds(ms: number, fine = false): string {
  if (fine && ms < 950) return `${(Math.max(100, ms) / 1000).toFixed(1)}s`;
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** Where the last step that called a tool begins. */
function lastToolStep(parts: readonly ChatPart[]): number {
  const lastTool = parts.findLastIndex(isToolPart);
  return parts.findLastIndex((part, i) => part.type === "step-start" && i < lastTool);
}

/**
 * A message's parts as blocks: text, the work in between (thoughts and tool calls of every step, in order) and, while
 * `answerable`, a card for each tool call that waits for the person's answer. A call they answered stays in sight,
 * where its card was, instead of folding away with the work: canceled ("denied"), or confirmed and waiting for the
 * other cards' answers ("approval"), since nothing runs before that. With `cards`, the app's cards follow the work they
 * came from.
 */
export function blocksOf(message: Pick<ChatMessage, "id" | "parts">, answerable = false, cards?: CardRules): Block[] {
  const awaiting = answerable && message.parts.some((part) => part.state === "approval-requested");
  const lastStep = lastToolStep(message.parts);
  const slotOf = (tool: string) => cards?.slot?.(tool) ?? tool;
  const blocks: Block[] = [];
  let shown: Block[] = [];
  let items: WorkItem[] = [];
  let workKey = "";
  let thought: ChatPart[] = [];
  const closeThought = () => {
    if (!thought.length) return;
    items.push({
      kind: "thought",
      key: `${workKey}:t${items.length}`,
      text: thought
        .map((p) => p.text?.trim())
        .filter(Boolean)
        .join("\n\n"),
      streaming: thought.some((p) => p.state === "streaming"),
    });
    thought = [];
  };
  const closeWork = () => {
    closeThought();
    if (items.length) blocks.push({ kind: "work", key: workKey, items });
    items = [];
    blocks.push(...shown);
    shown = [];
  };
  /** The card under the work a call is part of: a placeholder while it runs, then its result. */
  const showCard = (part: ChatPart, i: number, key: string, name: string, status: ToolStatus) => {
    if (!cards || (status !== "running" && status !== "done")) return;
    const timing = cards.timing(name);
    if (timing === "never") return;
    if (status === "running" ? !cards.live || timing === "answer" : !cards.has(part, name)) return;
    if (timing === "latest") {
      const slot = slotOf(name);
      const replaced = message.parts.slice(i + 1).some((later) => {
        if (!isToolPart(later)) return false;
        const other = toolNameOf(later);
        const state = toolStatusOf(later);
        return cards.timing(other) === "latest" && slotOf(other) === slot && (state === "running" || state === "done");
      });
      if (replaced) return;
    } else if (timing !== "change") {
      if (i < lastStep) return;
      const answering = !cards.live || message.parts.slice(i).some((later) => later.type === "text" && later.text?.trim());
      if (timing === "answer" && !answering) return;
    }
    shown.push({ kind: "card", key: `${key}:card`, name, status, part });
  };
  message.parts.forEach((part, i) => {
    if (part.type === "text") {
      if (!part.text?.trim()) return;
      closeWork();
      blocks.push({ kind: "text", key: `${message.id}:${i}`, text: part.text, streaming: part.state === "streaming" });
      return;
    }
    const tool = isToolPart(part);
    if (!tool && part.type !== "reasoning") return;
    if (!items.length && !thought.length) workKey = `${message.id}:w${i}`;
    if (!tool) {
      thought.push(part);
      return;
    }
    const status = toolStatusOf(part);
    const key = part.toolCallId ?? `${message.id}:${i}`;
    const name = toolNameOf(part);
    if (status === "approval" && answerable) {
      closeWork();
      blocks.push({ kind: "approval", key, name, part });
      return;
    }
    const queued = awaiting && part.state === "approval-responded" && status === "running";
    if (status === "denied" || queued) {
      closeWork();
      blocks.push({ kind: "answered", key, name, status: queued ? "approval" : "denied", part });
      return;
    }
    closeThought();
    items.push({ kind: "tool", key, name, status, part });
    showCard(part, i, key, name, status);
  });
  closeWork();
  return blocks;
}

/**
 * Work of a turn that is over: a call that never finished (the stream broke off) shows as failed, an unanswered approval
 * as denied.
 */
export function endedItems(items: readonly WorkItem[]): WorkItem[] {
  return items.map((item) => {
    if (item.kind === "thought") return item.streaming ? { ...item, streaming: false } : item;
    if (item.status === "approval") return { ...item, status: "denied" };
    if (item.status === "running") return { ...item, status: "error" };
    return item;
  });
}

export type Row = Extract<WorkItem, { kind: "thought" }> | { kind: "tools"; key: string; name: string; status: ToolStatus; parts: ChatPart[] };

/** Work as rows: calls of one tool that follow each other and went well share a row. */
export function rowsOf(items: readonly WorkItem[]): Row[] {
  const rows: Row[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (item.kind === "thought") rows.push(item);
    else if (last?.kind === "tools" && last.name === item.name && last.status === "done" && item.status === "done") last.parts.push(item.part);
    else rows.push({ kind: "tools", key: item.key, name: item.name, status: item.status, parts: [item.part] });
  }
  return rows;
}

/** Whether the assistant is busy with nothing on screen saying so: before the first part, and between steps. */
export function isWaiting(messages: readonly ChatMessage[], status: ChatRunStatus): boolean {
  if (status !== "submitted" && status !== "streaming") return false;
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return true;
  const blocks = blocksOf(last, true);
  const block = blocks.at(-1);
  if (!block) return true;
  // An earlier call still runs: answered cards go on together, a canceled one may come last.
  if (blocks.some((b) => b.kind === "work" && b.items.some((item) => item.kind === "tool" && item.status === "running"))) return false;
  if (block.kind === "approval" || block.kind === "card") return false;
  if (block.kind === "answered") return true;
  if (block.kind === "text") return !block.streaming;
  const item = block.items.at(-1);
  return item?.kind === "tool" ? item.status !== "running" : !item?.streaming;
}

/**
 * Whether a failed turn may be sent again. Not once it may have changed something: asking again could do it twice.
 * `isRead` says which tools only read.
 */
export function canRetry(messages: readonly ChatMessage[], isRead: (tool: string) => boolean): boolean {
  const last = messages.at(-1);
  if (!last) return false;
  return last.role !== "assistant" || last.parts.every((p) => !isToolPart(p) || p.state === "input-streaming" || isRead(toolNameOf(p)));
}
