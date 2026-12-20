// Copied from apps/tv-native/src/lib/subtitle-style-core.ts at 42233ae4. Keep it in step with tv-native; see apps/tv-mobile/README.md.
/**
 * How subtitles look when this device's player (mpv) draws them. Device-local. A burned-in subtitle is part of the
 * video picture, so none of this applies to it.
 */
export type SubtitleSize = "small" | "medium" | "large" | "xlarge";
export type SubtitleColor = "white" | "yellow" | "cyan" | "green";
export type SubtitleBackground = "none" | "outline" | "box";
export type SubtitlePosition = "bottom" | "raised" | "high";

export type SubtitleStyle = {
  size: SubtitleSize;
  color: SubtitleColor;
  background: SubtitleBackground;
  position: SubtitlePosition;
  /** Keep an ASS subtitle's own fonts, colours and outlines (only the size and position apply). Off: restyle it like the rest. */
  assStyling: boolean;
};

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  size: "medium",
  color: "white",
  background: "outline",
  position: "bottom",
  assStyling: true,
};

type Choice<T extends string> = { value: T; label: string };

export const SUBTITLE_SIZES: (Choice<SubtitleSize> & { scale: number })[] = [
  { value: "small", label: "Small (80%)", scale: 0.8 },
  { value: "medium", label: "Medium (100%)", scale: 1 },
  { value: "large", label: "Large (125%)", scale: 1.25 },
  { value: "xlarge", label: "Extra large (150%)", scale: 1.5 },
];

/** mpv colours are #AARRGGBB. */
export const SUBTITLE_COLORS: (Choice<SubtitleColor> & { mpv: string })[] = [
  { value: "white", label: "White", mpv: "#FFFFFFFF" },
  { value: "yellow", label: "Yellow", mpv: "#FFFFFF00" },
  { value: "cyan", label: "Cyan", mpv: "#FF00FFFF" },
  { value: "green", label: "Green", mpv: "#FF00FF00" },
];

export const SUBTITLE_BACKGROUNDS: Choice<SubtitleBackground>[] = [
  { value: "none", label: "None" },
  { value: "outline", label: "Outline" },
  { value: "box", label: "Box" },
];

/** `pos` is mpv's `sub-pos`: the subtitle's bottom edge as a percentage of the screen height (100 = mpv's default). */
export const SUBTITLE_POSITIONS: (Choice<SubtitlePosition> & { pos: number })[] = [
  { value: "bottom", label: "Bottom", pos: 100 },
  { value: "raised", label: "Raised", pos: 93 },
  { value: "high", label: "High", pos: 86 },
];

function pick<T extends string>(choices: Choice<T>[], v: unknown, fallback: T): T {
  return choices.some((c) => c.value === v) ? (v as T) : fallback;
}

/** Read a stored style, keeping the default for anything missing or unknown (an older or newer app's value). */
export function parseSubtitleStyle(raw: string | null | undefined): SubtitleStyle {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object") o = v as Record<string, unknown>;
  } catch {
    /* unreadable: defaults */
  }
  const d = DEFAULT_SUBTITLE_STYLE;
  return {
    size: pick(SUBTITLE_SIZES, o.size, d.size),
    color: pick(SUBTITLE_COLORS, o.color, d.color),
    background: pick(SUBTITLE_BACKGROUNDS, o.background, d.background),
    position: pick(SUBTITLE_POSITIONS, o.position, d.position),
    assStyling: typeof o.assStyling === "boolean" ? o.assStyling : d.assStyling,
  };
}

/** The choice after `current`, wrapping around (a settings row steps through its values on each press). */
export function nextChoice<T extends string>(choices: Choice<T>[], current: T): T {
  const i = choices.findIndex((c) => c.value === current);
  return choices[(i + 1) % choices.length]!.value;
}

export function choiceLabel<T extends string>(choices: Choice<T>[], value: T): string {
  return choices.find((c) => c.value === value)?.label ?? value;
}

/**
 * The mpv properties for a style. Every property is always set, so a change from one style to another never leaves
 * an earlier style's value behind, and they're all runtime properties: setting them restyles the subtitle on screen
 * with no reload. `sub-ass-override=scale` (mpv's default) keeps an ASS file's styling but still applies the size and position;
 * `force` replaces it with this style.
 */
export function mpvSubtitleProps(style: SubtitleStyle): [string, string][] {
  const scale = SUBTITLE_SIZES.find((s) => s.value === style.size)?.scale ?? 1;
  const color = SUBTITLE_COLORS.find((c) => c.value === style.color)?.mpv ?? "#FFFFFFFF";
  const pos = SUBTITLE_POSITIONS.find((p) => p.value === style.position)?.pos ?? 100;
  const background: [string, string][] =
    style.background === "box"
      ? [
          ["sub-border-style", "background-box"],
          ["sub-border-size", "3"],
          ["sub-back-color", "#C0000000"],
          ["sub-shadow-offset", "0"],
        ]
      : style.background === "outline"
        ? [
            ["sub-border-style", "outline-and-shadow"],
            ["sub-border-size", "3"],
            ["sub-border-color", "#FF000000"],
            ["sub-back-color", "#80000000"],
            ["sub-shadow-offset", "1"],
          ]
        : [
            ["sub-border-style", "outline-and-shadow"],
            ["sub-border-size", "0"],
            ["sub-shadow-offset", "0"],
          ];
  return [
    ["sub-scale", String(scale)],
    ["sub-color", color],
    ...background,
    ["sub-pos", String(pos)],
    ["sub-ass-override", style.assStyling ? "scale" : "force"],
  ];
}
