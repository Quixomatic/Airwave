import type { TextStyle } from "react-native";

/**
 * The phone's stand-in for tv-native's `cs()` / `scaled()` (features/guide/layout.ts). The components copied from
 * tv-native are authored in TV dp (a 1920-wide screen), and a phone is roughly half that, so the same numbers are
 * scaled down by one factor. This keeps the copied components' proportions intact.
 */
export const PHONE_SCALE = 0.55;

export const cs = (px: number) => px * PHONE_SCALE;

const SCALE_KEYS = new Set<string>([
  "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight",
  "top", "bottom", "left", "right",
  "margin", "marginTop", "marginBottom", "marginLeft", "marginRight", "marginHorizontal", "marginVertical",
  "padding", "paddingTop", "paddingBottom", "paddingLeft", "paddingRight", "paddingHorizontal", "paddingVertical",
  "borderRadius", "fontSize", "lineHeight", "gap", "rowGap", "columnGap",
]);

export function scaled<T extends TextStyle>(style: T): T {
  const out = { ...style } as Record<string, unknown>;
  for (const k in out) if (SCALE_KEYS.has(k) && typeof out[k] === "number") out[k] = (out[k] as number) * PHONE_SCALE;
  return out as T;
}
