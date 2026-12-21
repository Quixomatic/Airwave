// Phone layout for the boot splash ported from apps/tv-native/src/components/boot-splash.tsx; see boot-splash.tsx.

/**
 * Width of the Airwave mark, in dp, on the native launch screen and on the first frame of the animated splash. It has
 * to equal app.json's expo-splash-screen `imageWidth` so the hand-off from the native splash is seamless. At 72dp the
 * full lockup is about 270dp wide, which fits a 320dp phone in portrait, and it sits well inside Android 12+'s 192dp
 * icon circle.
 */
export const SPLASH_MARK_DP = 72;

/** tv-native's lockup is authored around a 200dp mark; every other size scales from that by this factor. */
export const TV_NATIVE_MARK_DP = 200;
export const SPLASH_SCALE = SPLASH_MARK_DP / TV_NATIVE_MARK_DP;

/** Mark height for the logo artwork (715 x 517). */
export const markHeight = (width: number) => Math.round((width * 517) / 715);

/**
 * How far right of its place in the lockup the mark starts, so it sits at the screen centre where the native splash
 * drew it: half the lockup width less half the mark.
 */
export function markStartOffset(lockupWidth: number, markWidth: number): number {
  if (!(lockupWidth > markWidth)) return 0;
  return (lockupWidth - markWidth) / 2;
}
