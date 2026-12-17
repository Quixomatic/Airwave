import { afterEach, describe, expect, test } from "bun:test";

import { registerSubtitleHandle, resetSubtitleHandles, srtToVtt, subtitleVtt, subtitleVttPath } from "./subtitle-proxy";

describe("srtToVtt", () => {
  test("rewrites timings, drops cue numbers and SRT-only markup", () => {
    const srt =
      "\uFEFF1\r\n00:00:01,000 --> 00:00:03,500 X1:100 X2:200 Y1:10 Y2:20\r\n<i>Hello</i>\r\n<font color=\"#ff0\">there</font>\r\n\r\n" +
      "2\r\n00:01:02,05 --> 01:00:00,000\r\n{\\an8}Top --> line\r\n\r\n\r\n" +
      "3\r\nnot a cue\r\n\r\n4\r\n00:00:09,000 --> 00:00:10,000\r\n\r\n";
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n00:00:01.000 --> 00:00:03.500\n<i>Hello</i>\nthere\n\n00:01:02.050 --> 01:00:00.000\nTop -> line\n",
    );
  });

  test("an empty file is a valid empty WebVTT", () => {
    expect(srtToVtt("")).toBe("WEBVTT\n\n\n");
  });
});

describe("subtitleVtt", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    resetSubtitleHandles();
  });

  const serve = (status: number, body: string) => {
    const seen: string[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      seen.push(String(input));
      return new Response(body, { status });
    }) as typeof fetch;
    return seen;
  };

  test("fetches the sidecar over the server's URL and converts SRT", async () => {
    const seen = serve(200, "1\n00:00:01,000 --> 00:00:02,000\nHi\n");
    const id = registerSubtitleHandle({ localUrl: "http://lan:32400/library/streams/5.srt?X-Plex-Token=t", format: "srt" });
    expect(subtitleVttPath(id)).toBe(`/api/v1/subtitles/${id}.vtt`);
    expect(await subtitleVtt(id)).toEqual({ kind: "vtt", body: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n" });
    expect(seen).toEqual(["http://lan:32400/library/streams/5.srt?X-Plex-Token=t"]);
  });

  test("passes a WebVTT sidecar through and rejects one that isn't", async () => {
    serve(200, "WEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\nHi");
    const vtt = registerSubtitleHandle({ localUrl: "http://lan/a.vtt", format: "vtt" });
    expect(await subtitleVtt(vtt)).toEqual({ kind: "vtt", body: "WEBVTT\n\n00:01.000 --> 00:02.000\nHi" });
    serve(200, "1\n00:00:01,000 --> 00:00:02,000\nHi");
    expect(await subtitleVtt(vtt)).toEqual({ kind: "unavailable" });
  });

  test("the same sidecar reuses its handle; unknown handles and Plex errors are reported", async () => {
    const a = registerSubtitleHandle({ localUrl: "http://lan/b.srt", format: "srt" });
    expect(registerSubtitleHandle({ localUrl: "http://lan/b.srt", format: "srt" })).toBe(a);
    expect(registerSubtitleHandle({ localUrl: "http://lan/c.srt", format: "srt" })).not.toBe(a);
    expect(await subtitleVtt("nope")).toEqual({ kind: "unknown" });
    serve(404, "");
    expect(await subtitleVtt(a)).toEqual({ kind: "unavailable" });
  });
});
