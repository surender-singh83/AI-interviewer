// Heat-map colours for 1-5 skill scores (F11-S7). An ordinal single-hue (blue) ramp from the
// dataviz reference palette, validated with `validate_palette.js --ordinal`: light mode on the
// white card (lightest step 2.06:1), dark mode on the dark card (#262626; darkest step 2.16:1).
// Dark mode is its own ramp, not a flip: higher scores get lighter, i.e. more contrast against
// the dark surface. Every cell also prints its number, so colour never carries meaning alone.

export interface ScoreCellStyle {
  /** Tailwind classes: background (light + dark) and a readable text colour on it. */
  className: string;
  label: string;
}

const STEPS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'bg-[#84b9f3] text-[#0e1a2b] dark:bg-[#1757ac] dark:text-white',
  2: 'bg-[#519ced] text-[#0e1a2b] dark:bg-[#2370cd] dark:text-white',
  3: 'bg-[#257de0] text-white dark:bg-[#338ced] dark:text-[#0e1a2b]',
  4: 'bg-[#1b64be] text-white dark:bg-[#6aabf1] dark:text-[#0e1a2b]',
  5: 'bg-[#0f4a96] text-white dark:bg-[#9dc8f7] dark:text-[#0e1a2b]',
};

/** Neutral for "insufficient data": never part of the ramp, so it cannot read as a low score. */
const MISSING = 'bg-muted text-muted-foreground';

export function scoreCellStyle(score: number | null | undefined): ScoreCellStyle {
  if (score === null || score === undefined) return { className: MISSING, label: 'n/a' };
  const step = Math.min(5, Math.max(1, Math.round(score))) as 1 | 2 | 3 | 4 | 5;
  return { className: STEPS[step], label: String(score) };
}

/** Legend entries, lowest first. */
export const HEATMAP_LEGEND = ([1, 2, 3, 4, 5] as const).map((s) => ({
  score: s,
  className: STEPS[s],
}));
