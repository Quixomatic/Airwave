import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import appJson from "../app.json";

// expo-sensors' Pedometer declares ACTIVITY_RECOGNITION, which makes Play demand a Health apps declaration.
// tv-mobile only uses DeviceMotion, so the permission stays blocked and Pedometer stays unused.
describe("Android permissions", () => {
  test("app.json blocks ACTIVITY_RECOGNITION", () => {
    expect(appJson.expo.android.blockedPermissions).toContain("android.permission.ACTIVITY_RECOGNITION");
  });

  test("no source file uses Pedometer", () => {
    const root = join(import.meta.dir, "..");
    const users = ["src", "app", "modules"]
      .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)))
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"))
      .filter((f) => /\bPedometer\b/.test(readFileSync(join(root, f), "utf8")));
    expect(users).toEqual([]);
  });
});
