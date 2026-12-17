/**
 * How a WebVTT subtitle on the <video> looks: its size and background, through `::cue` styling (a browser draws the
 * cue itself, so the color and position stay the browser's). Device-local. Burned-in subtitles are part of the video
 * picture, so none of this applies to them.
 */
export type SubtitleSize = "small" | "medium" | "large" | "xlarge";
export type SubtitleBackground = "none" | "outline" | "box";
export type SubtitleStyle = { size: SubtitleSize; background: SubtitleBackground };

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = { size: "medium", background: "outline" };

type Choice<T extends string> = { value: T; label: string };

export const SUBTITLE_SIZES: (Choice<SubtitleSize> & { scale: number })[] = [
  { value: "small", label: "Small (80%)", scale: 0.8 },
  { value: "medium", label: "Medium (100%)", scale: 1 },
  { value: "large", label: "Large (125%)", scale: 1.25 },
  { value: "xlarge", label: "Extra large (150%)", scale: 1.5 },
];

export const SUBTITLE_BACKGROUNDS: Choice<SubtitleBackground>[] = [
  { value: "none", label: "None" },
  { value: "outline", label: "Outline" },
  { value: "box", label: "Box" },
];

function pick<T extends string>(choices: Choice<T>[], v: unknown, fallback: T): T {
  return choices.some((c) => c.value === v) ? (v as T) : fallback;
}

/** Read a stored style, keeping the default for anything missing or unknown. */
export function parseSubtitleStyle(raw: string | null | undefined): SubtitleStyle {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object") o = v as Record<string, unknown>;
  } catch {
    /* unreadable: defaults */
  }
  return {
    size: pick(SUBTITLE_SIZES, o.size, DEFAULT_SUBTITLE_STYLE.size),
    background: pick(SUBTITLE_BACKGROUNDS, o.background, DEFAULT_SUBTITLE_STYLE.background),
  };
}

export function nextChoice<T extends string>(choices: Choice<T>[], current: T): T {
  const i = choices.findIndex((c) => c.value === current);
  return choices[(i + 1) % choices.length]!.value;
}

export function choiceLabel<T extends string>(choices: Choice<T>[], value: T): string {
  return choices.find((c) => c.value === value)?.label ?? value;
}

const OUTLINE = "0 0 4px #000, 0 0 4px #000, 2px 2px 2px #000, -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000";

/** The `::cue` rule for a style. The size scales the browser's own cue size (it already follows the video's height). */
export function cueCss(style: SubtitleStyle): string {
  const scale = SUBTITLE_SIZES.find((s) => s.value === style.size)?.scale ?? 1;
  const background =
    style.background === "box"
      ? "background-color: rgba(0, 0, 0, 0.75); text-shadow: none;"
      : style.background === "outline"
        ? `background-color: transparent; text-shadow: ${OUTLINE};`
        : "background-color: transparent; text-shadow: none;";
  return `video::cue { font-size: ${scale * 100}%; ${background} }`;
}

const KEY = "airwave.subtitleStyle";
const STYLE_ID = "airwave-subtitle-style";

let current: SubtitleStyle | null = null;

export function getSubtitleStyle(): SubtitleStyle {
  if (current) return current;
  try {
    current = parseSubtitleStyle(localStorage.getItem(KEY));
  } catch {
    current = DEFAULT_SUBTITLE_STYLE;
  }
  return current;
}

/** Save the style and restyle the subtitle on screen right away. */
export function setSubtitleStyle(next: SubtitleStyle): void {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
  applySubtitleStyle();
}

/** Put the saved style's `::cue` rule in the document (one <style> element, replaced on each change). */
export function applySubtitleStyle(): void {
  let el = document.getElementById(STYLE_ID);
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = cueCss(getSubtitleStyle());
}
