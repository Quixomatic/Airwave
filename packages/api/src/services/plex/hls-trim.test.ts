import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveMasterVariant, trimHlsPlaylist } from "./hls-trim";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "__fixtures__", "plex-hls", name), "utf8");

/** A Plex transcode index exactly as Plex writes it (byte-identical to the captured 7209-segment movie playlists,
 *  which are too big to commit): header, every segment of the item from 0, ENDLIST. */
function plexIndex(opts: { segments: number; offset: number; target?: number; last?: number }): string {
  const target = opts.target ?? 1;
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    '#EXT-X-MAP:URI="header"',
    `#EXT-X-TARGETDURATION:${target}`,
    `#EXT-X-START:TIME-OFFSET=${opts.offset.toFixed(6)}`,
    "#EXT-X-ALLOW-CACHE:NO",
    "#EXT-X-MEDIA-SEQUENCE:0",
  ];
  for (let i = 0; i < opts.segments; i++) {
    const d = i === opts.segments - 1 && opts.last != null ? opts.last : target;
    lines.push(`#EXTINF:${d}, nodesc`, `${String(i).padStart(5, "0")}.ts`);
  }
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}
const BASE = "https://203-0-113-7.abc.plex.direct:32400";
const TOKEN = "tok/en+1";
const playlistUrl = (session: string) => `${BASE}/video/:/transcode/universal/session/${session}/base/index.m3u8`;

const uris = (playlist: string) => playlist.split("\n").filter((l) => l !== "" && !l.startsWith("#"));
const tag = (playlist: string, name: string) => playlist.split("\n").filter((l) => l.startsWith(name));

const CASES = [
  // Burned subtitles, 1 s segments, a 2 h movie tuned in at 1h45m and at 2 min (synthesized; see plexIndex).
  { name: "movie burn deep", index: () => plexIndex({ segments: 7209, offset: 6300 }), session: "channelguide-13966-606e5a03", offset: 6300, first: 6300, total: 7209, seg: "06300.ts" },
  { name: "movie burn shallow", index: () => plexIndex({ segments: 7209, offset: 120 }), session: "channelguide-13966-a16bcea4", offset: 120, first: 120, total: 7209, seg: "00120.ts" },
  // Captured verbatim from Plex: a 10 s-segment copy transcode at 1h45m, and an episode with burned subtitles.
  { name: "movie copy deep (captured)", index: () => fixture("c-movie-noburn-deep.index.m3u8"), session: "channelguide-13966-d1ba1168", offset: 6300, first: 630, total: 721, seg: "00630.ts" },
  { name: "episode burn (captured)", index: () => fixture("d-episode-burn.index.m3u8"), session: "channelguide-10105-faae0334", offset: 900, first: 900, total: 1301, seg: "00900.ts" },
] as const;

describe("trimHlsPlaylist on captured Plex playlists", () => {
  for (const c of CASES) {
    test(c.name, () => {
      const url = playlistUrl(c.session);
      const r = trimHlsPlaylist(c.index(), { playlistUrl: url, token: TOKEN });
      if (!r.ok) throw new Error(r.reason);
      expect(r.offset).toBe(c.offset);
      expect(r.firstIndex).toBe(c.first);
      expect(r.segments).toBe(c.total - c.first);
      const p = r.playlist;
      expect(p.startsWith("#EXTM3U\n")).toBe(true);
      expect(p.endsWith("#EXT-X-ENDLIST\n")).toBe(true);
      expect(tag(p, "#EXT-X-START")).toEqual([]);
      expect(tag(p, "#EXT-X-MEDIA-SEQUENCE")).toEqual([`#EXT-X-MEDIA-SEQUENCE:${c.first}`]);
      expect(tag(p, "#EXT-X-VERSION")).toEqual(["#EXT-X-VERSION:7"]);
      expect(tag(p, "#EXT-X-TARGETDURATION")).toHaveLength(1);
      const base = url.slice(0, url.lastIndexOf("/") + 1);
      const tok = `X-Plex-Token=${encodeURIComponent(TOKEN)}`;
      expect(tag(p, "#EXT-X-MAP")).toEqual([`#EXT-X-MAP:URI="${base}header?${tok}"`]);
      const segs = uris(p);
      expect(segs).toHaveLength(c.total - c.first);
      expect(segs[0]).toBe(`${base}${c.seg}?${tok}`);
      expect(segs.every((s) => s.startsWith(base) && s.endsWith(tok))).toBe(true);
      expect(tag(p, "#EXTINF")).toHaveLength(segs.length);
      const head = p.split("\n");
      expect(head.indexOf("#EXT-X-MAP:" + `URI="${base}header?${tok}"`)).toBeLessThan(head.findIndex((l) => l.startsWith("#EXTINF")));
    });
  }

  test("the 10 s-segment playlist keeps Plex's short final segment", () => {
    const r = trimHlsPlaylist(fixture("c-movie-noburn-deep.index.m3u8"), { playlistUrl: playlistUrl("s") });
    if (!r.ok) throw new Error(r.reason);
    expect(r.firstStart).toBe(6300);
    expect(tag(r.playlist, "#EXTINF").at(-1)).toBe("#EXTINF:9, nodesc");
  });
});

describe("resolveMasterVariant", () => {
  test("resolves Plex's relative variant against the start.m3u8 URL", () => {
    const masterUrl = `${BASE}/video/:/transcode/universal/start.m3u8?session=x&X-Plex-Token=old`;
    const r = resolveMasterVariant(fixture("a-movie-burn-deep.master.m3u8"), masterUrl, TOKEN);
    if (!r.ok) throw new Error(r.reason);
    expect(r.variantUri).toBe("session/channelguide-13966-606e5a03/base/index.m3u8");
    expect(r.variantUrl).toBe(
      `${BASE}/video/:/transcode/universal/session/channelguide-13966-606e5a03/base/index.m3u8?X-Plex-Token=${encodeURIComponent(TOKEN)}`,
    );
  });

  test("rejects a media playlist, multiple variants and garbage", () => {
    expect(resolveMasterVariant(fixture("d-episode-burn.master.m3u8"), BASE).ok).toBe(true);
    expect(resolveMasterVariant(fixture("d-episode-burn.index.m3u8"), BASE).ok).toBe(false);
    const two = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2\nb.m3u8\n";
    expect(resolveMasterVariant(two, BASE).ok).toBe(false);
    expect(resolveMasterVariant("<html>503</html>", BASE).ok).toBe(false);
    expect(resolveMasterVariant("", BASE).ok).toBe(false);
  });
});

describe("trimHlsPlaylist edge cases and fallbacks", () => {
  const url = "http://plex.local:32400/s/base/index.m3u8";
  const mk = (body: string[], head = ["#EXT-X-VERSION:7", '#EXT-X-MAP:URI="header"', "#EXT-X-TARGETDURATION:1"]) =>
    ["#EXTM3U", ...head, ...body].join("\n");
  const segs = (n: number, d = 1) => Array.from({ length: n }, (_, i) => [`#EXTINF:${d}, nodesc`, `${String(i).padStart(5, "0")}.ts`]).flat();
  const reason = (r: ReturnType<typeof trimHlsPlaylist>) => (r.ok ? "ok" : r.reason);

  test("offset inside a segment picks that segment; a boundary picks the next", () => {
    const body = ["#EXT-X-START:TIME-OFFSET=2.5", "#EXT-X-MEDIA-SEQUENCE:0", ...segs(5), "#EXT-X-ENDLIST"];
    const mid = trimHlsPlaylist(mk(body), { playlistUrl: url });
    expect(mid.ok && mid.firstIndex).toBe(2);
    const edge = trimHlsPlaylist(mk(body).replace("2.5", "3"), { playlistUrl: url });
    expect(edge.ok && edge.firstIndex).toBe(3);
  });

  test("offset 0 keeps every segment", () => {
    const r = trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=0.000000", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url });
    expect(r.ok && r.firstIndex).toBe(0);
    expect(r.ok && uris(r.playlist)).toHaveLength(3);
  });

  test("an existing MEDIA-SEQUENCE is advanced, CRLF and fractional EXTINF are handled", () => {
    const body = ["#EXT-X-START:TIME-OFFSET=2.1", "#EXT-X-MEDIA-SEQUENCE:40", ...segs(4, 1.001), "#EXT-X-ENDLIST"];
    const r = trimHlsPlaylist(mk(body).replaceAll("\n", "\r\n"), { playlistUrl: url });
    if (!r.ok) throw new Error(r.reason);
    expect(r.firstIndex).toBe(2);
    expect(r.firstStart).toBeCloseTo(2.002, 6);
    expect(tag(r.playlist, "#EXT-X-MEDIA-SEQUENCE")).toEqual(["#EXT-X-MEDIA-SEQUENCE:42"]);
    expect(r.playlist.includes("\r")).toBe(false);
  });

  test("same-origin absolute URIs and an existing token are left alone; per-segment tags travel with their segment", () => {
    const body = [
      "#EXT-X-START:TIME-OFFSET=1",
      "#EXTINF:1,",
      "a.ts",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-16T00:00:01Z",
      "#EXTINF:1,",
      "http://plex.local:32400/other/b.ts?X-Plex-Token=keep",
      "#EXT-X-ENDLIST",
    ];
    const r = trimHlsPlaylist(mk(body, ["#EXT-X-TARGETDURATION:1"]), { playlistUrl: url, token: "new" });
    if (!r.ok) throw new Error(r.reason);
    expect(uris(r.playlist)).toEqual(["http://plex.local:32400/other/b.ts?X-Plex-Token=keep"]);
    expect(r.playlist).toContain("#EXT-X-PROGRAM-DATE-TIME:2026-12-16T00:00:01Z\n#EXTINF:1,\nhttp://plex.local:32400/other/b.ts");
  });

  test("a URI on another origin never gets the token: the trim and the variant fall back", () => {
    const seg = (u: string) => ["#EXT-X-START:TIME-OFFSET=1", "#EXTINF:1,", "a.ts", "#EXTINF:1,", u, "#EXT-X-ENDLIST"];
    expect(reason(trimHlsPlaylist(mk(seg("https://evil.example/b.ts")), { playlistUrl: url, token: "t" }))).toBe("bad segment uri");
    expect(reason(trimHlsPlaylist(mk(seg("https://plex.local:32400/b.ts")), { playlistUrl: url, token: "t" }))).toBe("bad segment uri");
    expect(reason(trimHlsPlaylist(mk(seg("b.ts"), ['#EXT-X-MAP:URI="//evil.example/h"']), { playlistUrl: url, token: "t" }))).toBe("bad EXT-X-MAP uri");
    const off = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://evil.example/index.m3u8\n";
    expect(resolveMasterVariant(off, `${BASE}/video/:/transcode/universal/start.m3u8`, TOKEN)).toEqual({ ok: false, reason: "bad variant uri" });
  });


  test("fallbacks", () => {
    const ok = ["#EXT-X-START:TIME-OFFSET=1", ...segs(3), "#EXT-X-ENDLIST"];
    expect(reason(trimHlsPlaylist(mk(ok.slice(1)), { playlistUrl: url }))).toBe("no EXT-X-START");
    expect(reason(trimHlsPlaylist(mk(ok.slice(0, -1)), { playlistUrl: url }))).toBe("no EXT-X-ENDLIST");
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=3", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "EXT-X-START past the end",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=99999", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "EXT-X-START past the end",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=-4", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "negative EXT-X-START",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=abc", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "bad EXT-X-START",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe("no segments");
    expect(reason(trimHlsPlaylist("<html>503 Service Unavailable</html>", { playlistUrl: url }))).toBe("not an m3u8");
    expect(reason(trimHlsPlaylist("", { playlistUrl: url }))).toBe("not an m3u8");
    expect(reason(trimHlsPlaylist(fixture("a-movie-burn-deep.master.m3u8"), { playlistUrl: url }))).toBe("master playlist");
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", "#EXTINF:abc,", "a.ts", "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe("bad EXTINF");
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", "a.ts", "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "segment uri without EXTINF",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", ...segs(2), "#EXTINF:1,", "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "dangling EXTINF",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", "#EXT-X-MEDIA-SEQUENCE:x", ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "bad EXT-X-MEDIA-SEQUENCE",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", ...segs(1), "#EXT-X-DISCONTINUITY", ...segs(2), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "unsupported tag #EXT-X-DISCONTINUITY",
    );
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", '#EXT-X-KEY:METHOD=AES-128,URI="k"', ...segs(3), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "unsupported tag #EXT-X-KEY",
    );
    expect(reason(trimHlsPlaylist(mk(ok, ["#EXT-X-MAP:BYTERANGE=1"]), { playlistUrl: url }))).toBe("bad EXT-X-MAP");
    expect(reason(trimHlsPlaylist(mk(["#EXT-X-START:TIME-OFFSET=1", ...segs(1), '#EXT-X-MAP:URI="h2"', ...segs(2), "#EXT-X-ENDLIST"]), { playlistUrl: url }))).toBe(
      "EXT-X-MAP between segments",
    );
  });
});
