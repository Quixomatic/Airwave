import { TARGET_KEYS, isTargetKey, type TargetKey } from "../shared/targets";

export interface ParsedRunName {
  targets: TargetKey[];
  submit: boolean | null;
  sourceRunId: number | null;
}

const BUILD = /^store-builds:\s*(.*?)\s*@\s*[0-9a-f]{7,40}\s*\(submit:\s*(yes|no)\)/;
const SUBMIT = /^submit-store-build:\s*(\w+)\s+from run\s+(\d+)/;

/** Reads targets and the submit flag back out of the workflows' run-name (the runs API doesn't return inputs). */
export function parseRunName(title: string): ParsedRunName {
  const build = BUILD.exec(title);
  if (build) {
    const words = (build[1] ?? "").split(/\s+/).filter(Boolean);
    const targets = words.includes("all") ? [...TARGET_KEYS] : words.filter(isTargetKey);
    return { targets, submit: build[2] === "yes", sourceRunId: null };
  }
  const submit = SUBMIT.exec(title);
  if (submit) {
    const target = submit[1] ?? "";
    return { targets: isTargetKey(target) ? [target] : [], submit: true, sourceRunId: Number(submit[2]) };
  }
  return { targets: [], submit: null, sourceRunId: null };
}
