/**
 * Which way the phone is physically held, from the gravity vector in device coordinates (DeviceMotion's
 * accelerationIncludingGravity). Display rotation can't be used for this: on Android DeviceMotion's `orientation` is
 * the display's rotation, which a button's orientation lock changes before the phone moves. Returns null when the
 * phone is too flat to tell. No react-native imports, so bun can test it.
 */
export type Posture = "portrait" | "landscape";

export function postureFromGravity(g: { x: number; y: number } | null | undefined, margin = 2): Posture | null {
  if (!g) return null;
  const ax = Math.abs(g.x);
  const ay = Math.abs(g.y);
  if (ax > ay + margin) return "landscape";
  if (ay > ax + margin) return "portrait";
  return null;
}

/**
 * Whether a button's orientation lock can go back to the sensor: once the phone is held the way the button turned the
 * screen. Never while the system rotation lock is on, where releasing it would snap the screen back to the locked
 * orientation; there only the buttons rotate.
 */
export function releasesButtonLock(forced: Posture | null, held: Posture | null, autoRotate: boolean): boolean {
  return forced != null && held === forced && autoRotate;
}
