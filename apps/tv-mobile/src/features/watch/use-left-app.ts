import { useEffect, useRef } from "react";
import { AppState } from "react-native";

/** A count of the times the app left the foreground while mounted, for `gestureMayAct`. Read `.current`. */
export function useLeftAppCount() {
  const left = useRef(0);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") left.current += 1;
    });
    return () => sub.remove();
  }, []);
  return left;
}
