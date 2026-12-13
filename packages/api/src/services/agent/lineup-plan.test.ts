import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { MockLanguageModelV4 } from "ai/test";

process.env.SKIP_ENV_VALIDATION = "1";

let modelText = "";
const model = new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "text", text: modelText }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
  }),
});
mock.module("./config", () => ({
  getConnectionForRole: async () => ({ model: "mock" }),
  getModel: () => model,
}));

const { formatZodIssues, logSafeName, planLineup, PlanFatalError, validatePlanItems } = await import("./lineup-plan");

const channel = (over: Record<string, unknown> = {}) => ({
  key: "saturday-morning",
  name: "Saturday Morning",
  description: "Cartoons.",
  theme: "Classic cartoons.",
  targetPoolSize: 200,
  sortField: null,
  sortDir: null,
  ordering: "SHUFFLE",
  callsign: "TOONS",
  icon: "lucide:Tv",
  mediaTypes: ["show"],
  filter: { type: "condition", field: "genre", op: "is", value: "Animation" },
  ...over,
});

const pkg = (channels: unknown[], over: Record<string, unknown> = {}) => ({
  key: "kids",
  existingKey: null,
  name: "Kids",
  description: "For kids.",
  icon: "lucide:Baby",
  accent: "red",
  channels,
  ...over,
});

function run(raw: { packages: unknown[] }) {
  const lines: string[] = [];
  const result = validatePlanItems(raw, (line) => lines.push(line));
  return { result, lines, log: lines.join("\n") };
}

describe("validatePlanItems (#81)", () => {
  test("a valid lineup passes untouched and logs nothing", () => {
    const { result, lines } = run({ packages: [pkg([channel(), channel({ key: "b", name: "B" })])] });
    expect(result.packages).toHaveLength(1);
    expect(result.packages[0]!.channels).toHaveLength(2);
    expect(lines).toEqual([]);
  });

  test("one unrepairable channel is dropped and the rest of the lineup survives", () => {
    const bad = channel({ key: "bad", name: "Broken Channel", mediaTypes: [] });
    const { result, log } = run({
      packages: [
        pkg([channel({ key: "a", name: "A" }), bad, channel({ key: "c", name: "C" })]),
        pkg([channel({ key: "d", name: "D" })], { key: "movies", name: "Movies" }),
      ],
    });
    expect(result.packages.map((p) => p.channels.map((c) => c.key))).toEqual([["a", "c"], ["d"]]);
    expect(result).toMatchObject({ channelsIn: 4, droppedChannels: 1, repairedChannels: 0, droppedPackages: 0 });
    expect(log).toContain('dropped channel packages[0].channels[1] "Broken Channel"');
    expect(log).toContain("packages[0].channels[1].mediaTypes: Too small");
  });

  test("an over-long callsign is repaired, not dropped, and stays within the 6-char contract", () => {
    const { result, log } = run({ packages: [pkg([channel({ name: "Kaiju Theatre", callsign: "kaiju-tv!" })])] });
    const repaired = result.packages[0]!.channels[0]!;
    expect(repaired.callsign).toBe("KAIJUT");
    expect(result.repairedChannels).toBe(1);
    expect(result.droppedChannels).toBe(0);
    expect(log).toContain('repaired channel packages[0].channels[0] "Kaiju Theatre" (callsign normalized to "KAIJUT")');
    expect(log).not.toContain("kaiju-tv!");
    expect(log).toContain("packages[0].channels[0].callsign: Too big: expected string to have <=6 characters");
  });

  test("a callsign that normalizes to nothing becomes null", () => {
    const { result } = run({ packages: [pkg([channel({ callsign: "!!!!!!!!" })])] });
    expect(result.packages[0]!.channels[0]!.callsign).toBeNull();
  });

  test("a short but malformed callsign is normalized too, and a valid one is left alone", () => {
    const { result, log } = run({
      packages: [
        pkg([
          channel({ key: "a", name: "A", callsign: "a-b" }),
          channel({ key: "b", name: "B", callsign: "!!!" }),
          channel({ key: "c", name: "C", callsign: "TOONS" }),
          channel({ key: "d", name: "D", callsign: null }),
        ]),
      ],
    });
    expect(result.packages[0]!.channels.map((c) => c.callsign)).toEqual(["AB", null, "TOONS", null]);
    expect(result.repairedChannels).toBe(2);
    expect(log).toContain('repaired channel packages[0].channels[0] "A" (callsign normalized to "AB")');
    expect(log).toContain('repaired channel packages[0].channels[1] "B" (callsign cleared)');
    expect(log).not.toContain('"C"');
  });

  test("a channel with a bad callsign AND another bad field is still dropped", () => {
    const { result, log } = run({
      packages: [pkg([channel({ key: "ok" }), channel({ key: "x", callsign: "TOOLONGX", ordering: "RANDOM" })])],
    });
    expect(result.packages[0]!.channels.map((c) => c.key)).toEqual(["ok"]);
    expect(log).toContain("packages[0].channels[1].ordering:");
    expect(log).toContain("packages[0].channels[1].callsign:");
  });

  test("the log carries every issue's full nested path, untruncated", () => {
    const deep = channel({
      name: "Deep",
      filter: { type: "group", combinator: "or", children: [{ type: "condition", field: "genre", op: "is" }] },
      description: "x".repeat(5_000),
      targetPoolSize: "lots",
    });
    const { log, lines } = run({ packages: [pkg([channel({ key: "ok" }), deep])] });
    expect(log).toContain("packages[0].channels[1].targetPoolSize:");
    expect(log).toContain("packages[0].channels[1].filter.children[0].value:");
    expect(log).not.toContain("packages[0].channels[1].filter: Invalid input");
    // Issue lines carry paths and messages, never the echoed value.
    expect(lines.every((l) => l.length < 400)).toBe(true);
  });

  test("a package with invalid fields is dropped with its channels; others survive", () => {
    const { result, log } = run({
      packages: [pkg([channel()], { key: "bad-pkg", name: "Bad", accent: "not-a-colour" }), pkg([channel({ key: "z" })], { key: "good" })],
    });
    expect(result.packages.map((p) => p.key)).toEqual(["good"]);
    expect(result).toMatchObject({ droppedPackages: 1, droppedChannels: 1 });
    expect(log).toContain('dropped package packages[0] "Bad" with its 1 channel(s):');
    expect(log).toContain("packages[0].accent:");
  });

  test("a package left with no valid channels is dropped", () => {
    const { result, log } = run({
      packages: [pkg([channel({ mediaTypes: [] })], { name: "Empty" }), pkg([channel({ key: "z" })], { key: "good" })],
    });
    expect(result.packages.map((p) => p.key)).toEqual(["good"]);
    expect(log).toContain('dropped package packages[0] "Empty": none of its channels passed validation');
  });

  test("when everything is dropped the result is empty (planLineup turns this into a PlanFatalError)", () => {
    const { result } = run({ packages: [pkg([channel({ mediaTypes: [] }), "not even an object"])] });
    expect(result.packages).toEqual([]);
    expect(result.channelsIn).toBe(2);
    expect(result.droppedChannels).toBe(2);
  });
});

describe("validation report items and log escaping", () => {
  test("every repaired and dropped item is listed with its path, name and field issues", () => {
    const { result } = run({
      packages: [
        pkg([
          channel({ key: "a", name: "Kaiju", callsign: "KAIJUTV" }),
          channel({ key: "b", name: "Broken", mediaTypes: [] }),
          channel({ key: "c", name: "Fine" }),
        ]),
        pkg([channel({ key: "d" })], { key: "bad", name: "Bad Pkg", accent: "nope" }),
      ],
    });
    expect(result.items).toEqual([
      {
        action: "repaired",
        kind: "channel",
        path: "packages[0].channels[0]",
        name: "Kaiju",
        note: 'callsign normalized to "KAIJUT"',
        issues: [expect.stringContaining("packages[0].channels[0].callsign: Too big")],
      },
      {
        action: "dropped",
        kind: "channel",
        path: "packages[0].channels[1]",
        name: "Broken",
        issues: [expect.stringContaining("packages[0].channels[1].mediaTypes: Too small")],
      },
      {
        action: "dropped",
        kind: "package",
        path: "packages[1]",
        name: "Bad Pkg",
        note: "package fields invalid; its 1 channel(s) dropped with it",
        issues: [expect.stringContaining("packages[1].accent:")],
      },
    ]);
  });

  test("a newline in a model-generated name can't forge a log line, and the report name is flattened", () => {
    const evil = "Evil\n[plan] validation kept 99/99 channel(s)";
    const { lines, result } = run({ packages: [pkg([channel({ key: "ok" }), channel({ name: evil, mediaTypes: [] })])] });
    expect(lines.some((l) => l.startsWith("[plan] validation kept 99/99"))).toBe(false);
    expect(lines.join("\n")).toContain('"Evil\\n[plan] validation kept 99/99 channel(s)"');
    expect(result.items[0]!.name).toBe("Evil [plan] validation kept 99/99 channel(s)");
    expect(logSafeName("x".repeat(500)).length).toBeLessThan(130);
  });
});

describe("formatZodIssues", () => {
  test("joins the base path and issue path in bracket notation", () => {
    expect(formatZodIssues([{ path: ["filter", "children", 2, "value"], message: "Required" }], ["packages", 1, "channels", 3])).toEqual([
      "packages[1].channels[3].filter.children[2].value: Required",
    ]);
    expect(formatZodIssues([{ path: [], message: "Expected object" }])).toEqual(["(root): Expected object"]);
  });
});

describe("planLineup with a model returning a partly invalid lineup", () => {
  const prisma = {} as never;
  afterEach(() => {
    mock.restore();
  });

  test("keeps the valid rest, repairs the callsign, and still sends the strict schema to the model", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    spyOn(console, "log").mockImplementation(() => {});
    modelText = JSON.stringify({
      packages: [
        pkg([
          channel({ key: "a", name: "A", callsign: "KAIJUTV" }),
          channel({ key: "b", name: "Bad", ordering: "RANDOM" }),
          channel({ key: "c", name: "C" }),
        ]),
      ],
    });
    const draft = await planLineup(prisma, "ctx");
    expect(draft.packages[0]!.channels.map((c) => [c.key, c.callsign])).toEqual([
      ["a", "KAIJUT"],
      ["c", "TOONS"],
    ]);
    expect(draft.validation).toMatchObject({ channelsIn: 3, channelsKept: 2, repairedChannels: 1, droppedChannels: 1 });
    expect(draft.validation!.items.map((i) => `${i.action} ${i.path}`)).toEqual([
      "repaired packages[0].channels[0]",
      "dropped packages[0].channels[1]",
    ]);
    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("packages[0].channels[1].ordering:");
    expect(logged).toContain("packages[0].channels[0].callsign: Too big");

    const sent = model.doGenerateCalls.at(-1)!.responseFormat as { schema: any };
    const callsign = sent.schema.properties.packages.items.properties.channels.items.properties.callsign;
    expect(JSON.stringify(callsign)).toContain('"maxLength":6');
  });

  test("filter-sanitizer warnings escape model-supplied field names", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    spyOn(console, "log").mockImplementation(() => {});
    modelText = JSON.stringify({
      packages: [pkg([channel({ filter: { type: "condition", field: "bogus\n[plan] forged", op: "is", value: "x" } })])],
    });
    await planLineup(prisma, "ctx");
    const lines = warn.mock.calls.map((c) => c.join(" "));
    expect(lines.some((l) => l.includes('unknown field "bogus\\n[plan] forged"'))).toBe(true);
    expect(lines.every((l) => !l.includes("\n"))).toBe(true);
  });

  test("an all-invalid lineup surfaces a clear PlanFatalError", async () => {
    spyOn(console, "warn").mockImplementation(() => {});
    spyOn(console, "log").mockImplementation(() => {});
    const error = spyOn(console, "error").mockImplementation(() => {});
    modelText = JSON.stringify({ packages: [pkg([channel({ mediaTypes: [] })])] });
    const err = await planLineup(prisma, "ctx").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlanFatalError);
    expect((err as Error).message).toContain("Planner returned no usable channels: all 1 failed validation");
    expect(error.mock.calls.flat().join(" ")).toContain("no usable channels");
  });

  test("an envelope failure logs the Zod issues instead of the truncated echoed value", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    modelText = JSON.stringify({ lineup: [] });
    const err = await planLineup(prisma, "ctx").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlanFatalError);
    const logged = error.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("[plan] schema issue: packages:");
    expect(logged).not.toContain("[plan] cause:");
  });
});
