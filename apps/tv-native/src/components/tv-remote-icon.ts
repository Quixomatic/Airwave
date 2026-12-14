import { createLucideIcon } from "lucide-react-native";

/**
 * A TV remote (the Siri Remote's shape: a tall body, the clickpad on top, two rows of buttons below), drawn on lucide's
 * 24-unit grid so it takes the same size, color and stroke props as the lucide icons around it. lucide has no remote icon.
 */
export const TvRemote = createLucideIcon("TvRemote", [
  ["rect", { width: "10", height: "20", x: "7", y: "2", rx: "3", key: "tv-remote-body" }],
  ["circle", { cx: "12", cy: "7.5", r: "2.5", key: "tv-remote-clickpad" }],
  ["path", { d: "M10 14h.01", key: "tv-remote-b1" }],
  ["path", { d: "M14 14h.01", key: "tv-remote-b2" }],
  ["path", { d: "M10 18h.01", key: "tv-remote-b3" }],
  ["path", { d: "M14 18h.01", key: "tv-remote-b4" }],
]);
