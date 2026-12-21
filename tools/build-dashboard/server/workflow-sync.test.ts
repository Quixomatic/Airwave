import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { JOB_TARGETS, SUBMITTABLE, TARGET_KEYS, WORKFLOWS } from "../shared/targets";

// The dashboard dispatches these workflows by input name; this keeps its target list in step with them.
const WF = join(import.meta.dir, "..", "..", "..", ".github", "workflows");
type Workflow = { on: { workflow_dispatch: { inputs: Record<string, { type?: string; options?: string[] }> } } };
const load = (file: string) => Bun.YAML.parse(readFileSync(join(WF, file), "utf8")) as Workflow;

describe("workflow inputs match the dashboard's targets", () => {
  test("store-builds.yml has one boolean input per target, plus all and submit", () => {
    const inputs = load(WORKFLOWS.build).on.workflow_dispatch.inputs;
    expect(Object.keys(inputs).sort()).toEqual([...TARGET_KEYS, "all", "submit"].sort());
    for (const key of TARGET_KEYS) expect(inputs[key]?.type).toBe("boolean");
  });

  test("submit-store-build.yml accepts exactly the submittable targets", () => {
    const inputs = load(WORKFLOWS.submit).on.workflow_dispatch.inputs;
    expect(inputs.target?.options?.sort()).toEqual([...SUBMITTABLE].sort());
    expect(Object.keys(inputs).sort()).toEqual(["run_id", "target"]);
  });

  test("every matrix job name in store-builds.yml is mapped to its targets", () => {
    const text = readFileSync(join(WF, WORKFLOWS.build), "utf8");
    const names = [...text.matchAll(/add [\w-]+ "([^"]+)"|add [\w-]+ (\w+) xcode/g)].map((m) => m[1] ?? m[2]);
    expect(names.length).toBeGreaterThanOrEqual(7);
    for (const name of names) expect(JOB_TARGETS[name as string]).toBeDefined();
  });
});
