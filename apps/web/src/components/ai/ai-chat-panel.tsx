import { AiStar } from "@airwave/ui/components/ai-star";
import { Button } from "@airwave/ui/components/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@airwave/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { History, Loader2, MessageSquarePlus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";

import { useConfirm } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { PanelHeaderTitle } from "@/context/panel-header-provider";
import { ChatConversation } from "@/features/chat/chat-conversation";
import { uuid } from "@/lib/uuid";
import { trpc, trpcClient } from "@/utils/trpc";

/**
 * The AI assistant — the reserved `chat` global side panel. Streams from the active AI connection
 * (Vercel AI SDK `useChat` → `/api/ai/chat`), persists to the conversation history, and lets you
 * start a new chat or resume a past one. The conversation itself is `features/chat/chat-conversation.tsx`.
 */

/** Compact "time since" for the history list (e.g. "3m ago"). */
function relTime(value: string | Date): string {
  const diff = Math.max(0, Date.now() - new Date(value).getTime());
  const s = Math.floor(diff / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const Title = () => (
  <PanelHeaderTitle>
    <span className="flex items-center gap-2">
      <AiStar />
      AI Assistant
    </span>
  </PanelHeaderTitle>
);

export function AiChatPanel() {
  const navigate = useNavigate();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [activeId, setActiveId] = useState<string>(() => uuid());
  const [showHistory, setShowHistory] = useState(false);
  const conversations = useQuery(trpc.ai.conversations.queryOptions());
  const connections = useQuery(trpc.ai.list.queryOptions());

  // Chat needs a connection assigned to the CHAT role. None connected (or Chat cleared to disable it)
  // → an empty state over the whole panel with a link to Settings.
  const hasConns = (connections.data?.length ?? 0) > 0;
  const chatOff = !!connections.data && !connections.data.some((c) => c.isActive);
  if (chatOff) {
    return (
      <>
        <Title />
        <div className="flex h-full items-center justify-center">
          <EmptyState
            icon={Sparkles}
            title={hasConns ? "Chat is turned off" : "No model connected"}
            description={
              hasConns
                ? "No connection is assigned to Chat. Pick one under “How connections are used” in AI settings."
                : "Connect an AI model to build channels from your library just by chatting."
            }
            action={
              <Button onClick={() => void navigate({ to: "/settings/ai" })}>
                {hasConns ? "Open AI settings" : "Set up a model"}
              </Button>
            }
          />
        </div>
      </>
    );
  }

  const newChat = () => {
    setActiveId(uuid());
    setShowHistory(false);
  };
  const del = async (id: string) => {
    const ok = await confirm({
      title: "Delete this conversation?",
      description: "This permanently removes the chat and its messages.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    await trpcClient.ai.deleteConversation.mutate({ id });
    await conversations.refetch();
    if (id === activeId) newChat();
  };

  return (
    <>
      {confirmDialog}
      <Title />

      <div className="flex h-full flex-col">
        <div className="flex items-center gap-1 border-b p-2">
          <Button size="sm" variant="ghost" onClick={newChat}>
            <MessageSquarePlus className="h-4 w-4" />
            New chat
          </Button>
          <Button size="sm" variant={showHistory ? "secondary" : "ghost"} onClick={() => setShowHistory((v) => !v)}>
            <History className="h-4 w-4" />
            History
          </Button>
        </div>

        {showHistory ? (
          <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
            {conversations.data?.length ? (
              conversations.data.map((cv) => (
                <div key={cv.id} className="group bg-muted/60 hover:bg-muted flex items-start gap-2 rounded-md p-2 transition-colors">
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setActiveId(cv.id);
                      setShowHistory(false);
                    }}
                  >
                    <p className="truncate text-sm">{cv.title ?? "Untitled"}</p>
                    <p className="text-muted-foreground mt-1 text-xs tabular-nums">{relTime(cv.updatedAt)}</p>
                  </button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="shrink-0 opacity-0 group-hover:opacity-100"
                    aria-label="Delete"
                    onClick={() => void del(cv.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground p-3 text-sm">No conversations yet.</p>
            )}
          </div>
        ) : (
          <ChatLoader key={activeId} conversationId={activeId} onActivity={() => void conversations.refetch()} />
        )}
      </div>
    </>
  );
}

/** Loads a conversation's persisted messages, then mounts the streaming thread with them as initial. */
function ChatLoader({ conversationId, onActivity }: { conversationId: string; onActivity: () => void }) {
  // No cache: useChat only reads initialMessages on mount, so a cached copy from an earlier open would
  // hide every turn sent since.
  const initial = useQuery({ ...trpc.ai.messages.queryOptions({ id: conversationId }), gcTime: 0 });
  if (initial.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
      </div>
    );
  }
  return <ChatConversation conversationId={conversationId} initialMessages={(initial.data ?? []) as unknown as UIMessage[]} onActivity={onActivity} modelPicker={<ModelBadge />} />;
}

/** Footer badge showing the active model — click to switch the active connection (AI Elements' model-selector vibe). */
function ModelBadge() {
  const list = useQuery(trpc.ai.list.queryOptions());
  const conns = list.data ?? [];
  if (!conns.length) return null;
  const active = conns.find((c) => c.isActive);
  const setActive = async (id: string) => {
    await trpcClient.ai.setActive.mutate({ id });
    await list.refetch();
  };
  return (
    <Select value={active?.id ?? ""} onValueChange={(v) => void setActive(v as string)}>
      <SelectTrigger
        size="sm"
        className="text-muted-foreground hover:bg-accent h-7 gap-1.5 border-none bg-transparent px-2 text-xs shadow-none"
      >
        <Sparkles className="size-3.5" />
        <SelectValue>{(v) => conns.find((c) => c.id === v)?.model ?? "Select model"}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {conns.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name} · {c.model}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
