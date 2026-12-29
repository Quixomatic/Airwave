/**
 * When a swipe on the player may act. Kept pure so it can be tested.
 *
 * Leaving the app is itself a swipe: iOS's Home gesture is a swipe up from the bottom edge (full screen's "next
 * channel"), and Control Center and the notification list are swipes down from the top. A drag that starts in those
 * edge zones belongs to the system, and a drag the app left the foreground during (or that the system never cancelled
 * before the app came back) is not the viewer's: neither may change channel or close the player.
 */

/** How far in from the top and bottom edges a drag counts as the system's, at the least. */
export const SYSTEM_EDGE = 32;

export type EdgeInsets = { top: number; bottom: number };

/** Whether a drag starting at this height on a screen this tall starts in a system edge zone. */
export function inSystemEdge(startY: number, screenHeight: number, insets: EdgeInsets, edge = SYSTEM_EDGE): boolean {
  return startY < Math.max(insets.top, edge) || startY > screenHeight - Math.max(insets.bottom, edge);
}

/**
 * Whether a finished drag may act: the app is in the foreground, and it hasn't left it since the drag began. `leftAt`
 * and `leftNow` are counts of times the app left the foreground, read when the drag began and when it ended.
 */
export function gestureMayAct(leftAt: number, leftNow: number, appActive: boolean): boolean {
  return appActive && leftAt === leftNow;
}
