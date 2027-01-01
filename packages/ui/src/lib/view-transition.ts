import { flushSync } from "react-dom";

/**
 * Runs a state change as a view transition, so elements with a `view-transition-name` move to where they land (the
 * empty chat's input sliding to the bottom on the first message). Without the API, or when the person prefers less
 * motion, the change just happens.
 */
export function withViewTransition(update: () => void): void {
  if (!("startViewTransition" in document) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return update();
  document.startViewTransition(() => flushSync(update));
}
