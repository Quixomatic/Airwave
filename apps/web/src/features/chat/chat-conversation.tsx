/**
 * One conversation inside the AI Assistant panel (`components/ai/ai-chat-panel.tsx` is the frame: history, new chat).
 * A new chat is centered over drifting dots (the star, the welcome, the input, the suggestions); the first message
 * moves the input to the bottom. Answers, thoughts and tool calls are packages/ui chat-transcript.tsx, drawn from the
 * AI SDK's message parts, with the assistant's cards (./cards) after the work they came from. Stop, and errors from
 * the server with a retry when nothing can happen twice.
 */
import { useChat } from "@ai-sdk/react";
import { AiStar } from "@airwave/ui/components/ai-star";
import { Button } from "@airwave/ui/components/button";
import { ChatGlow } from "@airwave/ui/components/chat-glow";
import { ChatTranscript } from "@airwave/ui/components/chat-transcript";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@airwave/ui/components/input-group";
import { canRetry, type ChatPart, toolStatusOf } from "@airwave/ui/lib/chat-transcript";
import { withViewTransition } from "@airwave/ui/lib/view-transition";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { AlertCircle, ArrowDown, ArrowUp, Loader2, RotateCcw, Square } from "lucide-react";
import { type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Response } from "@/components/ai-elements/response";
import { serverBase } from "@/lib/img";
import { cn } from "@/lib/utils";
import { trpc } from "@/utils/trpc";

import { ToolCard } from "./cards";
import { cardOf, type Lookups } from "./cards/model";
import { ToolApproval } from "./tool-approval";
import { isLookup, toolMeta } from "./tool-meta";
import { useChatLookups } from "./use-chat-lookups";

const SUGGESTIONS = ["What's in my library?", "List my channels", "Build a 90s sitcom channel", "Make a kids channel of animated shows", "Build a sci-fi movie channel", "Show my packages"];

/** A widened panel keeps the chat to a readable column. */
const COLUMN = "mx-auto w-full max-w-[640px]";

const describeTool = (name: string) => {
  const { title, icon } = toolMeta(name);
  return { title, icon };
};

/** Markdown at the chat's size: a panel has no room for a page's headings. */
const renderText = (text: string) => <Response className="[&_h1]:text-base! [&_h2]:text-base! [&_h3]:text-sm! [&_h4]:text-sm! [&_:is(h1,h2,h3,h4)]:mt-4! [&_:is(h1,h2,h3,h4)]:mb-1.5!">{text}</Response>;

export function ChatConversation({
  conversationId,
  initialMessages,
  onActivity,
  modelPicker,
}: {
  conversationId: string;
  initialMessages: UIMessage[];
  /** A turn settled: the history's titles and order may have changed. */
  onActivity: () => void;
  /** Sits in the input's footer. */
  modelPicker?: ReactNode;
}) {
  const transport = useMemo(() => new DefaultChatTransport({ api: `${serverBase()}/api/ai/chat`, credentials: "include" }), []);
  // `sendAutomaticallyWhen` is REQUIRED for tool approvals: without it `addToolApprovalResponse` only
  // records the decision locally (the card sticks on "Working") and never POSTs the resume request that
  // executes the approved tool. This predicate fires once the last assistant turn's approvals are answered.
  const { messages, sendMessage, regenerate, addToolApprovalResponse, status, stop, error, clearError } = useChat({
    id: conversationId,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });
  const queryClient = useQueryClient();
  const looks = useChatLookups();
  const [input, setInput] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  // The layout moves with the click, not when the message lands in the list.
  const [started, setStarted] = useState(false);
  const empty = messages.length === 0 && !started;
  const busy = status === "submitted" || status === "streaming";

  // A turn settled: refresh the history list, and the admin's channels and packages when it changed them (the pages
  // behind the panel, and the names the cards show).
  const wrote = messages.at(-1)?.parts.some((part) => part.type.startsWith("tool-") && !isLookup(part.type.slice(5)) && toolStatusOf(part as ChatPart) === "done") ?? false;
  useEffect(() => {
    // An error ends a turn too, and a write that ran before it still happened.
    if (status !== "ready" && status !== "error") return;
    onActivity();
    if (wrote) {
      void queryClient.invalidateQueries({ queryKey: trpc.channels.pathKey() });
      void queryClient.invalidateQueries({ queryKey: trpc.packages.pathKey() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    textarea.current?.focus({ preventScroll: true });
  }, []);

  // An approved write the server is carrying out: stopping would only drop its result, not the write.
  const writing = busy && ((messages.at(-1)?.parts as readonly ChatPart[] | undefined)?.some((part) => part.type.startsWith("tool-") && part.state === "approval-responded" && part.approval?.approved === true) ?? false);

  // Set with the click: the view transition runs the send a frame later, and a second Enter must not send twice.
  const sending = useRef(false);
  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy || sending.current) return;
    sending.current = true;
    clearError();
    const move = () => {
      sending.current = false;
      setStarted(true);
      setInput("");
      void sendMessage({ text: trimmed });
    };
    if (empty) withViewTransition(move);
    else move();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(input);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(input);
    }
  };

  const cards = useMemo<ComponentProps<typeof ChatTranscript>["cards"]>(() => cardRules(looks), [looks]);

  return (
    <div className="@container/chat relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="chat-conversation">
      {empty ? <ChatGlow className="absolute inset-0" /> : null}
      {/* One column for both layouts, so the input is the same element before and after the first message. */}
      <div className={cn("relative flex min-h-0 flex-1 flex-col", empty && "justify-center-safe gap-5 overflow-y-auto py-8")}>
        {empty ? (
          <Welcome />
        ) : (
          <MessageList turn={messages.filter((m) => m.role === "user").length}>
            <ChatTranscript
              messages={messages}
              status={status}
              describeTool={describeTool}
              renderText={renderText}
              renderApproval={(part, name) => (
                <ToolApproval part={part} name={name} title={describeTool(name).title} looks={looks} onAnswer={(id, approved) => void addToolApprovalResponse({ id, approved })} />
              )}
              cards={cards}
              className={COLUMN}
            />
          </MessageList>
        )}
        <div className={cn("flex shrink-0 flex-col gap-3 px-3", COLUMN, !empty && "pt-2 pb-3")} style={{ viewTransitionName: "chat-composer" }}>
          {error ? (
            <div role="alert" className="border-destructive/40 bg-destructive/8 text-destructive-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs" data-testid="chat-error">
              <AlertCircle className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 wrap-anywhere">{error.message || "Something went wrong while answering."}</span>
              {canRetry(messages, isLookup) ? (
                <Button type="button" variant="ghost" size="xs" className="-my-1 -mr-1.5" data-testid="chat-retry" onClick={() => void regenerate()}>
                  <RotateCcw />
                  Try again
                </Button>
              ) : null}
            </div>
          ) : null}
          <form onSubmit={submit}>
            <InputGroup className="bg-card dark:bg-card h-auto flex-col rounded-xl shadow-(--shadow-light)">
              <InputGroupTextarea
                ref={textarea}
                rows={2}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Ask about building channels…"
                data-testid="chat-input"
                className="max-h-40 min-h-[60px] w-full px-3 pt-2.5 pb-0 text-sm"
              />
              <InputGroupAddon align="block-end" className="cursor-default justify-between gap-2 px-2 font-normal">
                <span className="flex min-w-0 items-center">{modelPicker}</span>
                {busy ? (
                  <Button type="button" size="icon-sm" variant="outline" aria-label="Stop" title={writing ? "Applying the change" : undefined} data-testid="chat-stop" disabled={writing} onClick={() => void stop()}>
                    {status === "submitted" || writing ? <Loader2 className="animate-spin" /> : <Square className="fill-current" />}
                  </Button>
                ) : (
                  <Button type="submit" size="icon-sm" aria-label="Send" data-testid="chat-send" disabled={!input.trim()}>
                    <ArrowUp />
                  </Button>
                )}
              </InputGroupAddon>
            </InputGroup>
          </form>
        </div>
        {empty ? (
          <div className={cn("flex shrink-0 flex-wrap justify-center gap-2 px-3", COLUMN)} data-testid="chat-suggestions">
            {SUGGESTIONS.map((suggestion) => (
              <Button key={suggestion} type="button" variant="outline" size="sm" onClick={() => send(suggestion)} className="bg-card dark:bg-card h-8 rounded-full px-3.5 font-normal">
                {suggestion}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The transcript's card rules over the tools' metadata: when a card shows, and how it is drawn. */
function cardRules(looks: Lookups): NonNullable<ComponentProps<typeof ChatTranscript>["cards"]> {
  return {
    timing: (tool) => toolMeta(tool).timing,
    slot: (tool) => toolMeta(tool).slot ?? tool,
    has: (part, tool) => cardOf(tool, { input: part.input, output: part.output, done: true }, looks) !== null,
    render: (part, name, status) => <ToolCard part={part} name={name} status={status} looks={looks} />,
  };
}

function Welcome() {
  return (
    <div className="mx-auto max-w-sm shrink-0 space-y-3 px-4 text-center" data-testid="chat-empty">
      <AiStar className="mx-auto size-11" />
      <div>
        <h3 className="text-base font-semibold">Airwave AI</h3>
        <p className="text-muted-foreground mt-1 text-sm text-balance">Ask me to explore your library and build channels and packages from it.</p>
      </div>
    </div>
  );
}

/**
 * Sticks to the newest message while the answer streams, unless the person scrolled up to read; a button goes back
 * down. `turn`: how many messages the person has sent.
 */
function MessageList({ turn, children }: { turn: number; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);
  const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  // A message the person sends brings the end back into view, wherever they had scrolled to.
  useLayoutEffect(() => {
    pinned.current = true;
    setAway(false);
  }, [turn]);
  useLayoutEffect(() => {
    if (pinned.current) toEnd();
  });
  // The room for messages changes too: the window, the panel's width, an error over the input, a poster loading in.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) toEnd();
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        role="log"
        onScroll={(event) => {
          const el = event.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          // Any move up lets go, however small, or the next words would pull a slow scroll back down.
          if (gap < 2) pinned.current = true;
          else if (el.scrollTop < lastTop.current) pinned.current = false;
          else if (gap < 48) pinned.current = true;
          lastTop.current = el.scrollTop;
          setAway(!pinned.current);
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4"
        data-testid="chat-messages"
      >
        {children}
      </div>
      {away ? (
        <Button type="button" variant="outline" size="icon" aria-label="Scroll to end" className="bg-card dark:bg-card absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-(--shadow-strong)" onClick={toEnd}>
          <ArrowDown />
        </Button>
      ) : null}
    </div>
  );
}
