import { describe, expect, mock, test } from "bun:test";

import type { UIMessage } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";

process.env.SKIP_ENV_VALIDATION = "1";

let reply = "";
const model = new MockLanguageModelV4({
  doStream: async () => ({
    stream: convertArrayToReadableStream([
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: reply },
      { type: "text-end", id: "t1" },
      {
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
      },
    ]),
  }),
});
const realConfig = await import("./config");
mock.module("./config", () => ({ ...realConfig, getActiveModel: async () => model }));

const { runAgentChat } = await import("./chat");
const { getConversationMessages } = await import("./conversations");

type Row = { id: string; conversationId: string; role: string; parts: unknown; createdAt: Date };

/** Just enough of Prisma for runAgentChat's persistence and the history read, over in-memory rows. */
function fakePrisma() {
  const conversations = new Map<string, { id: string; userId: string }>();
  const messages = new Map<string, Row>();
  let saves = 0;
  const prisma = {
    aiConversation: {
      upsert: async ({ create }: { create: { id: string; userId: string } }) => {
        if (!conversations.has(create.id)) conversations.set(create.id, { id: create.id, userId: create.userId });
        return conversations.get(create.id);
      },
      findFirst: async ({ where }: { where: { id: string; userId: string } }) => {
        const c = conversations.get(where.id);
        return c && c.userId === where.userId ? { id: c.id } : null;
      },
    },
    aiMessage: {
      upsert: async ({ where, create, update }: { where: { id: string }; create: Row; update: Partial<Row> }) => {
        saves++;
        const existing = messages.get(where.id);
        messages.set(where.id, existing ? { ...existing, ...update } : { ...create });
      },
      findMany: async ({ where }: { where: { conversationId: string; id?: { not: string } } }) =>
        [...messages.values()]
          .filter((m) => m.conversationId === where.conversationId && (where.id === undefined || m.id !== where.id.not))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    },
  };
  return { prisma: prisma as never, messages, saveCount: () => saves };
}

const userTurn = (id: string, text: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });

/** Run one chat turn, drain the stream, and wait for the on-finish persist to land. */
async function turn(db: ReturnType<typeof fakePrisma>, conversationId: string, messages: UIMessage[], text: string, newRows = 1) {
  reply = text;
  const before = db.saveCount();
  const res = await runAgentChat(db.prisma, "user-1", { conversationId, messages });
  const body = await res.text();
  for (let i = 0; i < 50 && db.saveCount() < before + messages.filter((m) => m.id).length * 2 + newRows; i++) await new Promise((r) => setTimeout(r, 5));
  const start = body.split("\n").find((l) => l.includes('"type":"start"'));
  return start ? (JSON.parse(start.replace(/^data: /, "")) as { messageId?: string }).messageId : undefined;
}

describe("runAgentChat persistence", () => {
  test("each conversation's final reply is saved under its own id and survives reopening", async () => {
    const db = fakePrisma();

    const idA = await turn(db, "conv-a", [userTurn("u-a", "hello A")], "reply A");
    const idB = await turn(db, "conv-b", [userTurn("u-b", "hello B")], "reply B");

    expect(idA).toBeTruthy();
    expect(idB).toBeTruthy();
    expect(idA).not.toBe(idB);
    expect(db.messages.has("")).toBe(false);

    const a = await getConversationMessages(db.prisma, "user-1", "conv-a");
    const b = await getConversationMessages(db.prisma, "user-1", "conv-b");
    expect(a.map((m) => [m.id, m.role, m.parts])).toEqual([
      ["u-a", "user", [{ type: "text", text: "hello A" }]],
      [idA!, "assistant", expect.arrayContaining([expect.objectContaining({ type: "text", text: "reply A" })])],
    ]);
    expect(b.map((m) => [m.id, m.role, m.parts])).toEqual([
      ["u-b", "user", [{ type: "text", text: "hello B" }]],
      [idB!, "assistant", expect.arrayContaining([expect.objectContaining({ type: "text", text: "reply B" })])],
    ]);
  });

  test("the streamed id matches the saved one, so the next turn updates that row instead of duplicating it", async () => {
    const db = fakePrisma();
    const first = await turn(db, "conv-c", [userTurn("u-1", "first")], "answer 1");
    const reopened = (await getConversationMessages(db.prisma, "user-1", "conv-c")) as UIMessage[];
    expect(reopened.map((m) => m.id)).toEqual(["u-1", first!]);

    const second = await turn(db, "conv-c", [...reopened, userTurn("u-2", "second")], "answer 2");
    const after = await getConversationMessages(db.prisma, "user-1", "conv-c");
    expect(after.map((m) => m.id)).toEqual(["u-1", first!, "u-2", second!]);
  });

  test("a continuation (approval resume) keeps the assistant's id and updates the same row", async () => {
    const db = fakePrisma();
    const first = await turn(db, "conv-f", [userTurn("u-f", "build it")], "proposing");
    const reopened = (await getConversationMessages(db.prisma, "user-1", "conv-f")) as UIMessage[];
    const resumed = await turn(db, "conv-f", reopened, "done", 0);
    expect(resumed).toBe(first);
    const after = await getConversationMessages(db.prisma, "user-1", "conv-f");
    expect(after.map((m) => m.id)).toEqual(["u-f", first!]);
  });

  test("a stale blank-id row is neither written nor shown in History", async () => {
    const db = fakePrisma();
    await turn(db, "conv-d", [userTurn("u-d", "hi")], "ok");
    db.messages.set("", { id: "", conversationId: "conv-d", role: "assistant", parts: [{ type: "text", text: "someone else's reply" }], createdAt: new Date(0) });
    await turn(db, "conv-d", [userTurn("", "blank"), userTurn("u-e", "again")], "ok 2");
    expect((db.messages.get("")!.parts as { text: string }[])[0]!.text).toBe("someone else's reply");
    const shown = await getConversationMessages(db.prisma, "user-1", "conv-d");
    expect(shown.some((m) => m.id === "")).toBe(false);
  });
});
