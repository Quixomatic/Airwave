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
