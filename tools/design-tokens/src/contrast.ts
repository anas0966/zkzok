/**
 * WCAG contrast checks for the semantic colour pairs of the design system.
 * @module design-tokens
 */

/** Minimum contrast for normal text (WCAG 2.1 AA). */
export const MIN_TEXT_CONTRAST = 4.5;

/** Text colour / background colour pairs that must stay readable in both themes. */
export const CONTRAST_PAIRS: readonly (readonly [text: string, background: string])[] = [
  ['foreground', 'background'],
  ['card-foreground', 'card'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'muted'],
  ['primary-foreground', 'primary'],
  ['secondary-foreground', 'secondary'],
  ['accent-foreground', 'accent'],
  ['destructive-foreground', 'destructive'],
  ['brand-foreground', 'brand'],
  ['destructive', 'destructive-subtle'],
  ['success', 'success-subtle'],
  ['warning', 'warning-subtle'],
  ['info', 'info-subtle'],
  ['ai', 'ai-subtle'],
  ['brand', 'brand-subtle'],
  ['destructive', 'background'],
  ['brand', 'background'],
];

/** A pair that failed the contrast check. */
export interface ContrastFailure {
  /** Theme where it failed. */
  readonly theme: string;
  /** Text colour token. */
  readonly text: string;
  /** Background colour token. */
  readonly background: string;
  /** Measured ratio, rounded to two decimals. */
  readonly ratio: number;
}

/**
 * Computes the relative luminance of a `#rrggbb` colour (WCAG 2.1 definition).
 *
 * @param hex - Colour as `#rrggbb` (an alpha suffix is ignored).
 * @returns Luminance between 0 (black) and 1 (white).
 * @throws Error when the colour is not a hex colour.
 */
export function calculateRelativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!match) throw new Error(`"${hex}" is not a #rrggbb colour.`);
  const [r, g, b] = [match[1], match[2], match[3]].map((part) => {
    const channel = parseInt(part ?? '0', 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes the WCAG contrast ratio between two colours.
 *
 * @param first - First colour.
 * @param second - Second colour.
 * @returns Ratio from 1 (same colour) to 21 (black on white).
 * @see calculateRelativeLuminance - luminance of each colour.
 */
export function calculateContrastRatio(first: string, second: string): number {
  const a = calculateRelativeLuminance(first);
  const b = calculateRelativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Checks every pair in `CONTRAST_PAIRS` in every theme.
 *
 * @param themes - Resolved colours per theme, e.g. `{ light: { background: '#ffffff', … } }`.
 * @param pairs - Pairs to check; defaults to the design system pairs.
 * @returns Failures below `MIN_TEXT_CONTRAST`; empty when all pass.
 * @throws Error when a pair names a colour that does not exist.
 * @see calculateContrastRatio - ratio of each pair.
 */
export function checkContrastPairs(
  themes: Readonly<Record<string, Readonly<Record<string, string>>>>,
  pairs: readonly (readonly [string, string])[] = CONTRAST_PAIRS,
): ContrastFailure[] {
  const failures: ContrastFailure[] = [];
  for (const [theme, colors] of Object.entries(themes)) {
    for (const [text, background] of pairs) {
      const fg = colors[text];
      const bg = colors[background];
      if (fg === undefined || bg === undefined)
        throw new Error(`Contrast pair ${text}/${background} not found in ${theme}.`);
      const ratio = calculateContrastRatio(fg, bg);
      if (ratio < MIN_TEXT_CONTRAST)
        failures.push({ theme, text, background, ratio: Math.round(ratio * 100) / 100 });
    }
  }
  return failures;
}
