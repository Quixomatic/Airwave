import { describe, expect, test } from "bun:test";
import { makeZip, rangeOf } from "./test-zip";
import { listEntries, readEntry } from "./zip";

describe("zip range reader", () => {
  test("lists entries and reads stored and deflated files", async () => {
    const json = new TextEncoder().encode(JSON.stringify({ target: "ipad", buildNumber: "46" }));
    const zip = makeZip([
      { name: "ipad.ipa", data: new Uint8Array(200_000).fill(7) },
      { name: "ipad.json", data: json, deflate: true },
      { name: "apple_tv.json", data: json },
    ]);
    const { read, reads } = rangeOf(zip);
    const entries = await listEntries(read, zip.length);
    expect(entries.map((e) => e.name)).toEqual(["ipad.ipa", "ipad.json", "apple_tv.json"]);
    const first = entries.find((e) => e.name === "ipad.json");
    expect(new TextDecoder().decode(await readEntry(read, first!))).toContain('"46"');
    const second = entries.find((e) => e.name === "apple_tv.json");
    expect(new TextDecoder().decode(await readEntry(read, second!))).toContain("ipad");
    // Never read the 200 KB binary: every range stays well under it.
    for (const [s, e] of reads) expect(e - s).toBeLessThan(70_000);
  });

  test("refuses to inflate an entry over the size budget", async () => {
    const zip = makeZip([{ name: "big.json", data: new Uint8Array(200_000).fill(32), deflate: true }]);
    const { read } = rangeOf(zip);
    const [entry] = await listEntries(read, zip.length);
    await expect(readEntry(read, entry!)).rejects.toThrow("too large");
  });

  test("rejects something that isn't a zip", async () => {
    const junk = new Uint8Array(100).fill(1);
    await expect(listEntries(rangeOf(junk).read, junk.length)).rejects.toThrow("Not a zip");
  });
});
