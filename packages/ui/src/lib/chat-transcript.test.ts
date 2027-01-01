import { describe, expect, test } from "bun:test";

import { blocksOf, canRetry, type CardRules, type ChatPart, endedItems, formatSeconds, isWaiting, rowsOf, toolStatusOf } from "./chat-transcript";

const tool = (name: string, state: string, extra: Partial<ChatPart> = {}): ChatPart => ({ type: `tool-${name}`, toolCallId: `${name}-${Math.random()}`, state, ...extra });
const done = (name: string, output: unknown = { ok: 1 }) => tool(name, "output-available", { output });
const text = (t: string, state = "done"): ChatPart => ({ type: "text", text: t, state });
const step: ChatPart = { type: "step-start" };
const msg = (...parts: ChatPart[]) => ({ id: "m1", role: "assistant", parts });

const TIMING: Record<string, "change" | "latest" | "record" | "answer" | "never"> = {
  create: "change",
  preview: "latest",
  search: "latest",
  get: "record",
  list: "answer",
  fields: "never",
};
const rules = (live: boolean, has = true): CardRules => ({ timing: (t) => TIMING[t] ?? "never", has: () => has, slot: (t) => (t === "search" ? "preview" : t), live });
const kinds = (parts: ChatPart[], live = false, answerable = true) => blocksOf(msg(...parts), answerable, rules(live)).map((b) => (b.kind === "card" ? `card:${b.name}:${b.status}` : b.kind));

describe("toolStatusOf", () => {
  test("maps the AI SDK's states", () => {
    expect(toolStatusOf(tool("x", "input-streaming"))).toBe("running");
    expect(toolStatusOf(tool("x", "approval-requested"))).toBe("approval");
    expect(toolStatusOf(tool("x", "approval-responded", { approval: { id: "a", approved: true } }))).toBe("running");
    expect(toolStatusOf(tool("x", "approval-responded", { approval: { id: "a", approved: false } }))).toBe("denied");
    expect(toolStatusOf(tool("x", "output-denied", { approval: { id: "a" } }))).toBe("denied");
    expect(toolStatusOf(tool("x", "output-error", { errorText: "boom" }))).toBe("error");
    expect(toolStatusOf(done("x"))).toBe("done");
  });
  test("a call the server closed out unanswered reads as canceled", () => {
    expect(toolStatusOf(done("x", { ok: false, note: "Approval was not completed — no change was applied." }))).toBe("denied");
  });
});

describe("blocksOf", () => {
  test("thoughts and calls fold into one work block between texts", () => {
    const blocks = blocksOf(msg({ type: "reasoning", text: "hm", state: "done" }, done("fields"), done("fields"), text("Here.")));
    expect(blocks.map((b) => b.kind)).toEqual(["work", "text"]);
    const work = blocks[0]!;
    expect(work.kind === "work" && work.items.map((i) => i.kind)).toEqual(["thought", "tool", "tool"]);
  });
  test("works with no reasoning parts at all", () => {
    expect(kinds([step, done("fields"), step, text("Done.")])).toEqual(["work", "text"]);
  });
  test("a write's card shows from the call on and stays", () => {
    expect(kinds([step, tool("create", "approval-responded", { approval: { id: "a", approved: true } })], true)).toEqual(["work", "card:create:running"]);
    expect(kinds([step, done("create"), step, done("fields"), step, text("ok")])).toEqual(["work", "card:create:done", "text"]);
  });
  test("an approval is its own block while answerable, and no card", () => {
    expect(kinds([step, tool("create", "approval-requested", { approval: { id: "a" } })], true)).toEqual(["approval"]);
  });
  test("only the newest preview of a turn keeps its card", () => {
    expect(kinds([step, done("preview"), step, done("preview"), step, text("two tries")])).toEqual(["work", "card:preview:done", "text"]);
    // A different tool in the same slot replaces it too; a failed later try does not.
    expect(kinds([step, done("preview"), step, done("search")])).toEqual(["work", "card:search:done"]);
    expect(kinds([step, done("preview"), step, tool("preview", "output-error", { errorText: "x" })])).toEqual(["work", "card:preview:done"]);
  });
  test("the newest preview survives later steps of other tools", () => {
    expect(kinds([step, done("preview"), step, done("fields"), step, tool("create", "approval-requested", { approval: { id: "a" } })], true)).toEqual(["work", "card:preview:done", "approval"]);
  });
  test("a running preview shows its placeholder only while the turn is live", () => {
    expect(kinds([step, tool("preview", "input-available")], true)).toEqual(["work", "card:preview:running"]);
    expect(kinds([step, tool("preview", "input-available")], false)).toEqual(["work"]);
  });
  test("a record's card gives way once the assistant goes on to another tool", () => {
    expect(kinds([step, done("get"), step, text("it is…")])).toEqual(["work", "card:get:done", "text"]);
    expect(kinds([step, done("get"), step, done("fields"), step, text("it is…")])).toEqual(["work", "text"]);
  });
  test("a listing's card waits for the answer", () => {
    expect(kinds([step, done("list")], true)).toEqual(["work"]);
    expect(kinds([step, done("list"), step, text("You have", "streaming")], true)).toEqual(["work", "card:list:done", "text"]);
    expect(kinds([step, tool("list", "input-available")], true)).toEqual(["work"]);
  });
  test("no card when the app has none for the result", () => {
    expect(blocksOf(msg(step, done("get"), step, text("x")), true, rules(false, false)).map((b) => b.kind)).toEqual(["work", "text"]);
  });
  test("a canceled call stays in sight; a confirmed one waits beside an open approval", () => {
    const parts = [tool("create", "approval-responded", { approval: { id: "a", approved: true } }), tool("create", "approval-requested", { approval: { id: "b" } }), tool("create", "output-denied", { approval: { id: "c" } })];
    const blocks = blocksOf(msg(...parts), true);
    expect(blocks.map((b) => (b.kind === "answered" ? `answered:${b.status}` : b.kind))).toEqual(["answered:approval", "approval", "answered:denied"]);
  });
});

describe("rows and endings", () => {
  test("calls of one tool in a row share a row", () => {
    const blocks = blocksOf(msg(done("fields"), done("fields"), done("get")));
    const work = blocks[0]!;
    if (work.kind !== "work") throw new Error("expected work");
    expect(rowsOf(work.items).map((r) => (r.kind === "tools" ? `${r.name}×${r.parts.length}` : r.kind))).toEqual(["fields×2", "get×1"]);
  });
  test("a turn that is over fails what never finished", () => {
    const blocks = blocksOf(msg({ type: "reasoning", text: "…", state: "streaming" }, tool("get", "input-available")));
    const work = blocks[0]!;
    if (work.kind !== "work") throw new Error("expected work");
    const ended = endedItems(work.items);
    expect(ended[0]).toMatchObject({ kind: "thought", streaming: false });
    expect(ended[1]).toMatchObject({ kind: "tool", status: "error" });
  });
});

describe("isWaiting", () => {
  const user = { id: "u", role: "user", parts: [text("hi")] };
  test("before the first part and between steps, not while something shows work", () => {
    expect(isWaiting([user], "submitted")).toBe(true);
    expect(isWaiting([user, msg(done("get"))], "streaming")).toBe(true);
    expect(isWaiting([user, msg(tool("get", "input-available"))], "streaming")).toBe(false);
    expect(isWaiting([user, msg(text("Hel", "streaming"))], "streaming")).toBe(false);
    expect(isWaiting([user, msg(tool("create", "approval-requested", { approval: { id: "a" } }))], "streaming")).toBe(false);
    expect(isWaiting([user, msg(done("get"))], "ready")).toBe(false);
  });
});

describe("canRetry", () => {
  const isRead = (t: string) => t !== "create";
  test("only when the failed turn could not have changed anything", () => {
    expect(canRetry([{ id: "u", role: "user", parts: [text("hi")] }], isRead)).toBe(true);
    expect(canRetry([msg(done("get"), done("list"))], isRead)).toBe(true);
    expect(canRetry([msg(done("get"), done("create"))], isRead)).toBe(false);
    expect(canRetry([msg(tool("create", "input-streaming"))], isRead)).toBe(true);
    expect(canRetry([], isRead)).toBe(false);
  });
});

test("formatSeconds", () => {
  expect(formatSeconds(400, true)).toBe("0.4s");
  expect(formatSeconds(400)).toBe("1s");
  expect(formatSeconds(4200)).toBe("4s");
  expect(formatSeconds(65_000)).toBe("1m 05s");
});
