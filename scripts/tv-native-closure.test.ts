import { describe, expect, test } from "bun:test";

import { closure, snapshotKey, type Lock } from "./tv-native-closure";

const lock = (): Lock => ({
  importers: {
    "apps/tv-native": {
      dependencies: {
        "react-native": { specifier: "npm:react-native-tvos@0.88.1-0", version: "react-native-tvos@0.88.1-0(react@19.3.0)" },
        "@airwave/mpv-player": { specifier: "workspace:*", version: "link:../../packages/mpv-player" },
        expo: { specifier: "~58.1.3", version: "58.1.3(react@19.3.0)" },
      },
    },
    "packages/mpv-player": {
      dependencies: { "@expo/config-plugins": { specifier: "~58.0.14", version: "58.0.14(typescript@5.9.3)" } },
    },
    "apps/other": { dependencies: { lodash: { specifier: "^4", version: "4.17.21" } } },
  },
  snapshots: {
    "react-native-tvos@0.88.1-0(react@19.3.0)": { dependencies: { "hermes-compiler": "1.0.0" } },
    "hermes-compiler@1.0.0": {},
    "expo@58.1.3(react@19.3.0)": {},
    "@expo/config-plugins@58.0.14(typescript@5.9.3)": {},
    "@expo/config-plugins@58.0.14(typescript@6.0.3)": {},
    "lodash@4.17.21": {},
  },
});

describe("snapshotKey", () => {
  test("plain versions get the package name", () => {
    expect(snapshotKey("expo", "58.1.3(@babel/core@7.29.7)(react@19.3.0)")).toBe("expo@58.1.3(@babel/core@7.29.7)(react@19.3.0)");
  });
  test("aliases resolve to the real package", () => {
    expect(snapshotKey("react-native", "react-native-tvos@0.88.1-0(react@19.3.0)")).toBe("react-native-tvos@0.88.1-0(react@19.3.0)");
    expect(snapshotKey("x", "@scope/real@1.0.0")).toBe("@scope/real@1.0.0");
  });
});

describe("closure", () => {
  test("follows aliases and linked workspace importers, and leaves other apps out", () => {
    const c = JSON.parse(closure(lock()));
    expect(Object.keys(c.importers).sort()).toEqual(["apps/tv-native", "packages/mpv-player"]);
    expect(Object.keys(c.snapshots)).toContain("hermes-compiler@1.0.0");
    expect(Object.keys(c.snapshots)).toContain("@expo/config-plugins@58.0.14(typescript@5.9.3)");
    expect(Object.keys(c.snapshots)).not.toContain("lodash@4.17.21");
  });

  test("an edge changed behind an alias is detected", () => {
    const changed = lock();
    changed.snapshots!["react-native-tvos@0.88.1-0(react@19.3.0)"] = { dependencies: { "hermes-compiler": "2.0.0" } };
    changed.snapshots!["hermes-compiler@2.0.0"] = {};
    expect(closure(changed)).not.toBe(closure(lock()));
  });

  test("a change inside a linked package's importer is detected", () => {
    const changed = lock();
    changed.importers["packages/mpv-player"]!.dependencies!["@expo/config-plugins"]!.version = "58.0.14(typescript@6.0.3)";
    expect(closure(changed)).not.toBe(closure(lock()));
  });

  test("a change in an unrelated app is not", () => {
    const changed = lock();
    changed.importers["apps/other"]!.dependencies!.lodash!.version = "4.17.20";
    changed.snapshots!["lodash@4.17.20"] = {};
    expect(closure(changed)).toBe(closure(lock()));
  });

  test("a missing snapshot fails loudly", () => {
    const broken = lock();
    delete broken.snapshots!["hermes-compiler@1.0.0"];
    expect(() => closure(broken)).toThrow("hermes-compiler@1.0.0");
  });
});
