import { useState } from "react";

import {
  choiceLabel,
  getSubtitleStyle,
  nextChoice,
  setSubtitleStyle,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_COLORS,
  SUBTITLE_POSITIONS,
  SUBTITLE_SIZES,
  type SubtitleStyle,
} from "../../lib/subtitle-style";

const BURNED = "Changes apply right away. Burned-in subtitles (during a transcode) are part of the picture and can't be restyled.";

/** The General page's subtitle style rows: each click steps to the next value and restyles the subtitle on screen. */
export function useSubtitleStyleRows(): { label: string; sublabel: string; onClick: () => void }[] {
  const [style, setStyle] = useState<SubtitleStyle>(getSubtitleStyle);
  const update = (patch: Partial<SubtitleStyle>) => {
    const next = { ...style, ...patch };
    setSubtitleStyle(next);
    setStyle(next);
  };
  return [
    {
      label: `Subtitle size: ${choiceLabel(SUBTITLE_SIZES, style.size)}`,
      sublabel: `Click for the next size. ${BURNED}`,
      onClick: () => update({ size: nextChoice(SUBTITLE_SIZES, style.size) }),
    },
    {
      label: `Subtitle text color: ${choiceLabel(SUBTITLE_COLORS, style.color)}`,
      sublabel: `Click for the next color. ${BURNED}`,
      onClick: () => update({ color: nextChoice(SUBTITLE_COLORS, style.color) }),
    },
    {
      label: `Subtitle background: ${choiceLabel(SUBTITLE_BACKGROUNDS, style.background)}`,
      sublabel: `None, a dark outline around the letters, or a dark box behind the text. ${BURNED}`,
      onClick: () => update({ background: nextChoice(SUBTITLE_BACKGROUNDS, style.background) }),
    },
    {
      label: `Subtitle position: ${choiceLabel(SUBTITLE_POSITIONS, style.position)}`,
      sublabel: `Raise subtitles off the bottom edge, e.g. above a TV's own overlays. ${BURNED}`,
      onClick: () => update({ position: nextChoice(SUBTITLE_POSITIONS, style.position) }),
    },
    {
      label: style.assStyling ? "Use the file's ASS styling: on" : "Use the file's ASS styling: off",
      sublabel: style.assStyling
        ? "Styled (ASS) subtitles keep the file's own fonts, colors and outlines; only the size and position apply. Click to style them like the rest."
        : "Styled (ASS) subtitles use your size, color, background and position instead of the file's look. Click to keep the file's styling.",
      onClick: () => update({ assStyling: !style.assStyling }),
    },
  ];
}
