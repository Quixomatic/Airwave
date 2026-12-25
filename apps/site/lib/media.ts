/**
 * Heavy site media (the demo clips) lives in the `airwave-media` Cloudflare R2 bucket, not in `public/`, so it
 * isn't billed as Vercel transfer. Object keys carry a content hash and are served with
 * `Cache-Control: public, max-age=31536000, immutable`, so a browser fetches each clip once.
 * Upload new or changed clips with `node apps/site/scripts/upload-media.mjs` and paste its output below.
 */
export const MEDIA_ORIGIN = "https://airwave-media.turboforge.io";

const DEMO_FILES = {
  "channel-surf": "channel-surf.eae4bee1d5.mp4",
  "dvr-bumper": "dvr-bumper.31ef06a047.mp4",
  "filtered-pick": "filtered-pick.15738d6c69.mp4",
  "guide-surf": "guide-surf.65d68b5c14.mp4",
  lenses: "lenses.78e2d7e4b6.mp4",
  "mini-player": "mini-player.544ec124ba.mp4",
  restart: "restart.9b55abeddb.mp4",
  "tune-in-info": "tune-in-info.4919c12d4b.mp4",
} as const;

export type DemoClip = keyof typeof DEMO_FILES;

export function demo(name: DemoClip): string {
  return `${MEDIA_ORIGIN}/demos/${DEMO_FILES[name]}`;
}
