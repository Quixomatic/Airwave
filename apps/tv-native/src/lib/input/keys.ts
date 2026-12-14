/**
 * Semantic keys — the RN-TV analogue of tv-web's `lib/input/keys.ts`. On a TV build the remote's
 * D-pad arrives via `useTVEventHandler` as already-semantic event types ('up'/'select'/'menu'/…),
 * so normalization is just a rename to our vocabulary. Everything downstream (the dispatcher, the
 * guide's zone machine) deals in `SemanticKey`, identical to tv-web.
 */
export type SemanticKey =
  | "up"
  | "down"
  | "left"
  | "right"
  | "ok"
  | "okLong"
  // Press-and-hold on ◄/► (from tvOS/Android-TV `longLeft`/`longRight`): a `*Hold` on press-start and a
  // shared `holdEnd` on release. A zone that wants hold-repeat (the player chrome's scrubber) starts its
  // own interval on `leftHold`/`rightHold` and stops on `holdEnd`; zones that don't care just ignore them.
  | "leftHold"
  | "rightHold"
  | "holdEnd"
  | "back"
  | "chUp"
  | "chDown"
  | "digit"
  | "playPause"
  | "unknown";

/** `digit` carries 0–9 in `digit`. (Number/channel keys don't arrive via `useTVEventHandler` on the
 *  current RN-TV targets — the on-screen keypad / CH buttons drive that logic directly; these types
 *  exist so a future native key path or a webOS build can feed the same handlers.) */
export type KeyEvent = {
  key: SemanticKey;
  digit?: number;
  /** "swipe" when the key is a step from the touchpad swipe stepper (absent for button presses). */
  source?: "swipe";
  /** On a swipe step: true only for the first step of the gesture. Zones act on a transition (into another area) only when this is
   *  true, so one long swipe stops at the edge of a list. */
  fresh?: boolean;
};

/** True for a swipe step after the first of its gesture: such a step moves within the current area but never into another. */
export const isSwipeContinuation = (e: KeyEvent): boolean => e.source === "swipe" && !e.fresh;

/** react-native-tvos `useTVEventHandler` eventType → SemanticKey.
 *  We map ONLY the reliable inputs: the discrete clickpad-edge presses (`up/down/left/right`), select,
 *  menu, and the dedicated `playPause` media button (a real physical key on the Siri remote — routed
 *  through the same dispatcher so a key layer, e.g. the player, can claim it). We deliberately DO NOT map
 *  the Siri remote's touch `swipeUp/swipeDown/swipeLeft/swipeRight`
 *  — the touchpad is imprecise, so a stray thumb-brush fires a spurious direction, and since every
 *  direction here is a real transition (open panel / channel-surf / mini / sidebar), that read as the
 *  UI "randomly" jumping. The clickpad edges are the true d-pad (physical, reliable — unlike an LG
 *  wheel's detents, a swipe has none). Swipes come back the deliberate way instead: the touchpad's continuous
 *  pan feeds the swipe stepper (`touchpad.ts`), which paces steps per zone and dispatches them itself. */
export function tvEventToKey(eventType: string): SemanticKey {
  switch (eventType) {
    case "up":
      return "up";
    case "down":
      return "down";
    case "left":
      return "left";
    case "right":
      return "right";
    case "select":
      return "ok";
    case "longSelect":
      return "okLong"; // hold OK — the Siri-remote stand-in for the LG green button (jump to the mini)
    case "menu":
      return "back";
    case "playPause":
      return "playPause"; // dedicated media button → toggles the playing channel (claimed by the player layer)
    default:
      return "unknown";
  }
}
