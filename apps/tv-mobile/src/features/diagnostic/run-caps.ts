import { Platform } from "react-native";

import { api, type CapTest } from "@/lib/api";
import { getServerUrl } from "@/lib/auth";
import { deviceId } from "@/lib/device";

/**
 * The capability run, lifted from tv-native's Diagnostic (features/diagnostic/diagnostic.tsx) without its TV UI.
 * mpv plays each matrix clip; decoded = mpv parsed a frame with real dimensions. Results go to /api/v1/caps/result,
 * then the audio verdict is derived across clips, exactly as tv-native does.
 */
export type Auto = {
  decoded: boolean;
  decodedWidth: number;
  decodedHeight: number;
  hasTrackApi?: boolean;
  audioTrackPresent?: boolean;
  audioOk?: boolean;
  error?: string;
};
export type TestCtx = { onLoad: (mi: { width: number; height: number }) => void; onError: (msg: string) => void };

// Software AV1 decode crashes mpv on Apple hardware, and the server already transcodes AV1 for "ios", so it's
// recorded unsupported without decoding (tv-native does the same).
const CRASHY_VIDEO_ON_APPLE = new Set(["av1"]);
export const skipDecode = (t: { video?: string | null }) => Platform.OS === "ios" && !!t.video && CRASHY_VIDEO_ON_APPLE.has(t.video);

export function runOne(test: CapTest, ctxRef: { current: TestCtx | null }, setSource: (s: string | null) => void): Promise<Auto> {
  return new Promise((resolve) => {
    let settled = false;
    let info: { width: number; height: number } | null = null;
    const snap = (err?: string): Auto => {
      const decoded = !err && !!info && info.width > 0 && info.height > 0;
      return { decoded, decodedWidth: info?.width ?? 0, decodedHeight: info?.height ?? 0, hasTrackApi: true, audioTrackPresent: decoded, error: err };
    };
    const finish = (r: Auto) => {
      if (settled) return;
      settled = true;
      clearTimeout(hard);
      ctxRef.current = null;
      resolve(r);
    };
    ctxRef.current = {
      onLoad: (mi) => {
        info = { width: mi.width, height: mi.height };
        finish(snap());
      },
      onError: (msg) => finish(snap(msg || "decode error")),
    };
    setSource(`${getServerUrl()}${test.url}`);
    const hard = setTimeout(() => finish(snap(info ? undefined : "timeout (no frame)")), 10000);
  });
}

/** One write per test, sent once its audio verdict is known (a second write would race the first). */
export function upsert(test: CapTest, r: Auto, audioOk?: boolean) {
  return api.capsResult({
      deviceId: deviceId(),
      testId: test.id,
      container: test.container,
      video: test.video,
      audio: test.audio,
      feature: test.feature,
      subtitle: test.subtitle,
      decoded: r.decoded,
      decodedWidth: r.decodedWidth,
      decodedHeight: r.decodedHeight,
      error: r.error,
    ...(audioOk === undefined ? {} : { audioOk }),
  });
}

/** The cross-clip audio verdict (tv-native's rule): a listed track → true; tracks seen elsewhere but none here on a decoded clip → false. */
export function audioVerdict(r: Auto, anyTrackPresent: boolean): boolean | undefined {
  if (r.audioTrackPresent) return true;
  if (r.hasTrackApi && anyTrackPresent && r.decoded) return false;
  return undefined;
}
