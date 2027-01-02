/**
 * Turns the Figma export into plain token maps (colours, typography, radii, shadows, text styles).
 * @module design-tokens
 */
import {
  findCollection,
  resolveVariableValue,
  type FigmaExport,
  type FigmaMeasure,
  type FigmaShadow,
} from './figma-export.ts';

/** Interface languages and the Figma typography mode for each. */
export const LANGUAGE_MODES = { en: 'English', ar: 'Arabic' } as const;
/** Themes and the Figma colour mode for each. */
export const THEME_MODES = { light: 'Light', dark: 'Dark' } as const;

/** Fallback stacks appended after the Figma font family. */
const FONT_FALLBACKS = {
  en: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  ar: '"Segoe UI", Tahoma, "Geeza Pro", ui-sans-serif, system-ui, sans-serif',
} as const;

/** Typography values for one language. */
export interface LanguageTypography {
  /** CSS `font-family` value. */
  readonly fontFamily: string;
  /** Font sizes in rem, keyed by size name (`xs` … `6xl`). */
  readonly fontSizes: Readonly<Record<string, string>>;
}

/** A Figma text style converted to CSS values. */
export interface TextStyleUtility {
  /** Utility name without prefix, e.g. `heading-h1`. */
  readonly name: string;
  /** CSS `font-size`: a `var(--font-size-*)` when bound, else rem. */
  readonly fontSize: string;
  /** CSS `font-weight`. */
  readonly fontWeight: number;
  /** Unitless line height. */
  readonly lineHeight: string;
  /** Letter spacing in em (before the Arabic zero-tracking rule). */
  readonly letterSpacing: string;
}

/**
 * Formats pixels as rem on a 16px root, trimming trailing zeros.
 *
 * @param pixels - Size in pixels.
 * @returns e.g. `0.8125rem`, or `0` for zero.
 */
export function formatPixelsAsRem(pixels: number): string {
  return pixels === 0 ? '0' : `${String(Number((pixels / 16).toFixed(4)))}rem`;
}

/**
 * Rounds a number to at most `digits` decimals and returns it as text.
 *
 * @param value - The number.
 * @param digits - Maximum decimals.
 * @returns The rounded number as a string.
 */
export function formatRounded(value: number, digits = 3): string {
  return String(Number(value.toFixed(digits)));
}

/**
 * Converts a Figma line height to a unitless CSS value relative to the font size.
 *
 * @param lineHeight - Figma line height.
 * @param fontSize - Font size in pixels.
 * @returns e.g. `1.1`, or `normal` for AUTO.
 * @see formatRounded - rounding.
 */
export function convertLineHeight(lineHeight: FigmaMeasure, fontSize: number): string {
  if (lineHeight.unit === 'AUTO') return 'normal';
  const ratio =
    lineHeight.unit === 'PERCENT' ? lineHeight.value / 100 : lineHeight.value / fontSize;
  return formatRounded(ratio);
}

/**
 * Converts a Figma letter spacing to em, so it scales with the font size.
 *
 * @param letterSpacing - Figma letter spacing.
 * @param fontSize - Font size in pixels.
 * @returns e.g. `-0.025em`, or `0` when there is no spacing.
 * @see formatRounded - rounding.
 */
export function convertLetterSpacing(letterSpacing: FigmaMeasure, fontSize: number): string {
  const em =
    letterSpacing.unit === 'PERCENT' ? letterSpacing.value / 100 : letterSpacing.value / fontSize;
  return em === 0 ? '0' : `${formatRounded(em, 4)}em`;
}

/**
 * Maps a Figma font style name to a CSS font weight.
 *
 * @param fontStyle - e.g. `Regular`, `Semi Bold`, `SemiBold`, `Bold`.
 * @returns The numeric weight.
 * @throws Error for an unknown style.
 */
export function mapFontWeight(fontStyle: string): number {
  const weights: Record<string, number> = { regular: 400, medium: 500, semibold: 600, bold: 700 };
  const weight = weights[fontStyle.replace(/\s+/g, '').toLowerCase()];
  if (weight === undefined) throw new Error(`Unknown font style "${fontStyle}".`);
  return weight;
}

/**
 * Turns a Figma style name into a CSS-friendly slug.
 *
 * @param name - e.g. `Body/Small Medium`.
 * @returns e.g. `body-small-medium`.
 */
export function formatStyleSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Resolves every semantic colour for both themes.
 *
 * @param figma - The export.
 * @returns `{ light: { background: '#ffffff', … }, dark: { … } }`.
 * @see resolveVariableValue - follows aliases into Primitives.
 */
export function buildColorVariables(
  figma: FigmaExport,
): Record<keyof typeof THEME_MODES, Record<string, string>> {
  const collection = findCollection(figma, 'Color');
  const result = { light: {}, dark: {} } as Record<
    keyof typeof THEME_MODES,
    Record<string, string>
  >;
  for (const [theme, mode] of Object.entries(THEME_MODES) as [keyof typeof THEME_MODES, string][]) {
    for (const variable of collection.variables) {
      result[theme][variable.name] = String(resolveVariableValue(figma, variable, mode));
    }
  }
  return result;
}

/** The raw typography of one interface language, in pixels. */
export interface LanguageFontScale {
  /** The Figma font family, e.g. `Inter`. */
  readonly family: string;
  /** Font sizes in pixels, keyed by size name (`xs` … `6xl`). */
  readonly fontSizes: Readonly<Record<string, number>>;
}

/**
 * Reads one language's font family and font sizes in pixels, as Figma holds them. The web
 * stylesheet turns them into rem; the phone app uses them as they are (P6-01).
 *
 * @param figma - The export.
 * @param language - The interface language.
 * @returns The family and the sizes.
 * @see buildTypographyVariables - the stylesheet's values.
 * @see buildNativeTokens - the phone app's values.
 */
export function readLanguageFontScale(
  figma: FigmaExport,
  language: keyof typeof LANGUAGE_MODES,
): LanguageFontScale {
  const mode = LANGUAGE_MODES[language];
  const fontSizes: Record<string, number> = {};
  let family = '';
  for (const variable of findCollection(figma, 'Typography').variables) {
    const value = resolveVariableValue(figma, variable, mode);
    if (variable.name === 'font/sans') family = String(value);
    if (variable.name.startsWith('font-size/'))
      fontSizes[variable.name.slice('font-size/'.length)] = Number(value);
  }
  return { family, fontSizes };
}

/**
 * Builds the font family and font sizes for each interface language.
 *
 * @param figma - The export.
 * @returns Typography per language (`en`, `ar`).
 * @see readLanguageFontScale - the values in pixels.
 * @see formatPixelsAsRem - size conversion.
 */
export function buildTypographyVariables(
  figma: FigmaExport,
): Record<keyof typeof LANGUAGE_MODES, LanguageTypography> {
  const build = (language: keyof typeof LANGUAGE_MODES): LanguageTypography => {
    const { family, fontSizes } = readLanguageFontScale(figma, language);
    // Self-hosted variable fonts register as "<family> Variable" (Fontsource); the plain name covers local installs.
    return {
      fontFamily: `"${family} Variable", "${family}", ${FONT_FALLBACKS[language]}`,
      fontSizes: Object.fromEntries(
        Object.entries(fontSizes).map(([name, pixels]) => [name, formatPixelsAsRem(pixels)]),
      ),
    };
  };
  return { en: build('en'), ar: build('ar') };
}

/**
 * Reads the Spacing collection's values in pixels under one prefix (`space/`, `radius/`).
 *
 * @param figma - The export.
 * @param prefix - The name prefix, e.g. `radius/`.
 * @returns Name without the prefix to pixels, e.g. `{ md: 8 }`.
 * @see buildRadiusVariables - the stylesheet's radii.
 * @see buildNativeTokens - the phone app's spacing and radii.
 */
export function readSpacingPixels(figma: FigmaExport, prefix: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const variable of findCollection(figma, 'Spacing').variables) {
    if (!variable.name.startsWith(prefix)) continue;
    values[variable.name.slice(prefix.length)] = Number(
      resolveVariableValue(figma, variable, 'Value'),
    );
  }
  return values;
}

/**
 * Reads the corner radii (`radius/*` in the Spacing collection), skipping `none` and `full`
 * which Tailwind already provides.
 *
 * @param figma - The export.
 * @returns Radius name to pixel value, e.g. `{ md: '8px' }`.
 * @see readSpacingPixels - the values.
 */
export function buildRadiusVariables(figma: FigmaExport): Record<string, string> {
  const radii: Record<string, string> = {};
  for (const [name, pixels] of Object.entries(readSpacingPixels(figma, 'radius/'))) {
    if (name === 'none' || name === 'full') continue;
    radii[name] = `${String(pixels)}px`;
  }
  return radii;
}

/**
 * Formats one shadow layer as CSS.
 *
 * @param shadow - Figma drop shadow.
 * @returns e.g. `0 4px 6px -1px #0000001a`.
 */
export function formatShadowLayer(shadow: FigmaShadow): string {
  const formatPixels = (n: number): string => (n === 0 ? '0' : `${String(n)}px`);
  return `${formatPixels(shadow.offset.x)} ${formatPixels(shadow.offset.y)} ${formatPixels(shadow.radius)} ${formatPixels(shadow.spread)} ${shadow.color ?? '#0000'}`;
}

/**
 * Converts the `Shadow/*` effect styles to CSS `box-shadow` values.
 *
 * @param figma - The export.
 * @returns Shadow name to value, e.g. `{ md: '0 4px 6px -1px …, …' }`.
 * @see formatShadowLayer - each layer.
 */
export function buildShadowVariables(figma: FigmaExport): Record<string, string> {
  const shadows: Record<string, string> = {};
  for (const style of figma.effectStyles) {
    if (!style.name.startsWith('Shadow/')) continue;
    const layers = style.effects.filter((e) => e.type === 'DROP_SHADOW').map(formatShadowLayer);
    shadows[formatStyleSlug(style.name.slice('Shadow/'.length))] = layers.join(', ');
  }
  return shadows;
}

/**
 * Converts every Figma text style to CSS values. A bound font size becomes a variable,
 * so it follows the Arabic sizes automatically.
 *
 * @param figma - The export.
 * @returns One utility per text style, in Figma order.
 * @see convertLineHeight - line height.
 * @see convertLetterSpacing - letter spacing.
 * @see mapFontWeight - weight.
 */
export function buildTextStyleUtilities(figma: FigmaExport): TextStyleUtility[] {
  return figma.textStyles.map((style) => {
    const boundSize = style.bound['fontSize'];
    return {
      name: formatStyleSlug(style.name),
      fontSize: boundSize
        ? `var(--${boundSize.replace('/', '-')})`
        : formatPixelsAsRem(style.fontSize),
      fontWeight: mapFontWeight(style.fontStyle),
      lineHeight: convertLineHeight(style.lineHeight, style.fontSize),
      letterSpacing: convertLetterSpacing(style.letterSpacing, style.fontSize),
    };
  });
}

/** A Figma text style in the phone app's terms: numbers, not CSS. */
export interface NativeTextStyle {
  /** The font size variable it follows (`font-size/sm` → `sm`), so Arabic takes its own size. */
  readonly size: string;
  /** Font weight as React Native takes it (`'600'`). */
  readonly fontWeight: string;
  /** Line height as a multiple of the font size; null for the font's own. */
  readonly lineHeight: number | null;
  /** Letter spacing in ems (none in Arabic, as on the web). */
  readonly letterSpacing: number;
}

/** Every token the phone app needs, from the same Figma export as the web (P6-01). */
export interface NativeTokens {
  /** Semantic colours per theme. */
  readonly colors: Record<keyof typeof THEME_MODES, Record<string, string>>;
  /** Font family and sizes in pixels per language. */
  readonly fonts: Record<keyof typeof LANGUAGE_MODES, LanguageFontScale>;
  /** Spacing steps in pixels (`space/4` → `4: 16`). */
  readonly space: Record<string, number>;
  /** Corner radii in pixels. */
  readonly radius: Record<string, number>;
  /** Text styles by slug (`heading-h1`, `body-default`). */
  readonly textStyles: Record<string, NativeTextStyle>;
}

/**
 * Builds the phone app's tokens: the web's colours, spacing, radii and text styles as numbers,
 * since React Native has no CSS variables or rem. A text style whose size Figma does not bind
 * to a size variable takes the nearest one.
 *
 * @param figma - The export.
 * @returns The tokens.
 * @see buildColorVariables - the colours.
 * @see readLanguageFontScale - the fonts.
 * @see readSpacingPixels - spacing and radii.
 * @see renderNativeTokensModule - writes them as a module.
 */
export function buildNativeTokens(figma: FigmaExport): NativeTokens {
  const fonts = { en: readLanguageFontScale(figma, 'en'), ar: readLanguageFontScale(figma, 'ar') };
  const sizes = Object.entries(fonts.en.fontSizes);
  const textStyles: Record<string, NativeTextStyle> = {};
  for (const style of figma.textStyles) {
    const bound = style.bound['fontSize'];
    const nearest = sizes.reduce((best, entry) =>
      Math.abs(entry[1] - style.fontSize) < Math.abs(best[1] - style.fontSize) ? entry : best,
    );
    const lineHeight = convertLineHeight(style.lineHeight, style.fontSize);
    const letterSpacing = convertLetterSpacing(style.letterSpacing, style.fontSize);
    textStyles[formatStyleSlug(style.name)] = {
      size: bound ? bound.slice('font-size/'.length) : nearest[0],
      fontWeight: String(mapFontWeight(style.fontStyle)),
      lineHeight: lineHeight === 'normal' ? null : Number(lineHeight),
      letterSpacing: letterSpacing === '0' ? 0 : Number(letterSpacing.slice(0, -2)),
    };
  }
  return {
    colors: buildColorVariables(figma),
    fonts,
    space: readSpacingPixels(figma, 'space/'),
    radius: readSpacingPixels(figma, 'radius/'),
    textStyles,
  };
}
