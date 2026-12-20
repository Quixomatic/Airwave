/// <reference types="bun" />
import { afterAll, expect, test } from "bun:test";

import { MIN, timelineOrigin } from "./geometry";

const tz = process.env.TZ;
process.env.TZ = "America/New_York";
afterAll(() => {
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

test("timelineOrigin keeps its lead in the repeated DST hour", () => {
  for (const iso of ["2026-11-01T05:45:00Z", "2026-11-01T06:45:00Z"]) {
    const now = new Date(iso);
    const lead = (now.getTime() - timelineOrigin(now).getTime()) / MIN;
    expect(lead).toBe(44);
  }
});
