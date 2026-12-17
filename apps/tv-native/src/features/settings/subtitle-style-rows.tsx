import { Pill, SettingRow } from "@/features/settings/settings-ui";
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
  useSubtitleStyle,
} from "@/lib/subtitle-style";

const BURNED = "Changes apply right away. Burned-in subtitles (during a transcode) are part of the picture and can't be restyled.";

type Row = { label: string; sublabel: string; value: string; press: () => void };

function update(patch: Partial<SubtitleStyle>): void {
  setSubtitleStyle({ ...getSubtitleStyle(), ...patch });
}

function rowsFor(s: SubtitleStyle): Row[] {
  return [
    {
      label: "Subtitle size",
      sublabel: BURNED,
      value: choiceLabel(SUBTITLE_SIZES, s.size),
      press: () => update({ size: nextChoice(SUBTITLE_SIZES, getSubtitleStyle().size) }),
    },
    {
      label: "Subtitle text color",
      sublabel: BURNED,
      value: choiceLabel(SUBTITLE_COLORS, s.color),
      press: () => update({ color: nextChoice(SUBTITLE_COLORS, getSubtitleStyle().color) }),
    },
    {
      label: "Subtitle background",
      sublabel: `None, a dark outline around the letters, or a dark box behind the text. ${BURNED}`,
      value: choiceLabel(SUBTITLE_BACKGROUNDS, s.background),
      press: () => update({ background: nextChoice(SUBTITLE_BACKGROUNDS, getSubtitleStyle().background) }),
    },
    {
      label: "Subtitle position",
      sublabel: `Raise subtitles off the bottom edge, e.g. above your TV's own overlays. ${BURNED}`,
      value: choiceLabel(SUBTITLE_POSITIONS, s.position),
      press: () => update({ position: nextChoice(SUBTITLE_POSITIONS, getSubtitleStyle().position) }),
    },
    {
      label: "Use the file's ASS styling",
      sublabel: s.assStyling
        ? "Styled (ASS) subtitles keep the file's own fonts, colors and outlines; only the size and position apply."
        : "Styled (ASS) subtitles use your size, color, background and position instead of the file's look.",
      value: s.assStyling ? "On" : "Off",
      press: () => update({ assStyling: !getSubtitleStyle().assStyling }),
    },
  ];
}

/** How many rows `SubtitleStyleRows` draws, for the page's focus count. */
export const SUBTITLE_STYLE_ROW_COUNT = rowsFor(getSubtitleStyle()).length;

/** Press row `i` (0-based within these rows): steps to its next value. */
export function pressSubtitleStyleRow(i: number): void {
  rowsFor(getSubtitleStyle())[i]?.press();
}

/** The Audio page's subtitle style rows. `first` is the page focus index of the first row. */
export function SubtitleStyleRows({ first, sel }: { first: number; sel: number }) {
  const style = useSubtitleStyle();
  return (
    <>
      {rowsFor(style).map((r, i) => (
        <SettingRow
          key={r.label}
          label={r.label}
          sublabel={r.sublabel}
          focused={sel === first + i}
          onPress={r.press}
          right={<Pill tone="accent">{r.value}</Pill>}
        />
      ))}
    </>
  );
}
