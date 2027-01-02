/**
 * The phone app's theme: the design tokens (generated from Figma, the web's values) for the
 * phone's light or dark setting and the interface language (P6-01).
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme, type TextStyle } from 'react-native';
import { readFontFamily } from './fonts.ts';
import { NATIVE_TOKENS } from './tokens.ts';

/** Light or dark. */
export type ColorScheme = keyof typeof NATIVE_TOKENS.colors;
/** A semantic colour (`background`, `muted-foreground`, …). */
export type ColorName = keyof (typeof NATIVE_TOKENS.colors)['light'];
/** A Figma text style (`heading-h3`, `body-default`, …). */
export type TextStyleName = keyof typeof NATIVE_TOKENS.textStyles;
/** A spacing step (`space/4` → `'4'`, 16 pixels). */
type SpaceStep = keyof typeof NATIVE_TOKENS.space;

/** What `useTheme` returns. */
export interface Theme {
  /** The scheme in use. */
  readonly scheme: ColorScheme;
  /** The scheme's colours. */
  readonly colors: Readonly<Record<ColorName, string>>;
  /** A text style in the current language. */
  readonly text: (name: TextStyleName) => TextStyle;
  /** Spacing steps in pixels. */
  readonly space: Readonly<Record<SpaceStep, number>>;
  /** Corner radii in pixels. */
  readonly radius: (typeof NATIVE_TOKENS)['radius'];
}

/** A text style's values as the generator writes them. */
export interface TokenTextStyle {
  /** The font size name it follows (`sm`). */
  readonly size: keyof (typeof NATIVE_TOKENS.fonts)['en']['fontSizes'];
  /** Font weight (`'600'`). */
  readonly fontWeight: NonNullable<TextStyle['fontWeight']>;
  /** Line height as a multiple of the size; null for the font's own. */
  readonly lineHeight: number | null;
  /** Letter spacing in ems. */
  readonly letterSpacing: number;
}

/**
 * Turns a text style's token values into React Native values for a language: the size from
 * the language's scale (Arabic has its own), the line height from the style's ratio, and no
 * letter spacing in Arabic, where it breaks the joins between letters (as on the web).
 *
 * @param style - The style's token values.
 * @param locale - The interface language.
 * @returns React Native text style values.
 * @see buildTextStyle - the same for a style by name.
 */
export function convertTokenTextStyle(style: TokenTextStyle, locale: SupportedLocale): TextStyle {
  const fontSize = NATIVE_TOKENS.fonts[locale].fontSizes[style.size];
  const lineHeight = style.lineHeight === null ? null : Math.round(fontSize * style.lineHeight);
  return {
    fontFamily: readFontFamily(locale, String(style.fontWeight)),
    fontSize,
    fontWeight: style.fontWeight,
    letterSpacing: locale === 'ar' ? 0 : Number((fontSize * style.letterSpacing).toFixed(2)),
    ...(lineHeight === null ? {} : { lineHeight }),
  };
}

/**
 * Builds a Figma text style for a language.
 *
 * @param name - The text style.
 * @param locale - The interface language.
 * @returns React Native text style values.
 * @see convertTokenTextStyle - the conversion of the values `pnpm tokens` generates.
 */
export function buildTextStyle(name: TextStyleName, locale: SupportedLocale): TextStyle {
  return convertTokenTextStyle(NATIVE_TOKENS.textStyles[name], locale);
}

/** The theme for the nearest provider; null outside one. */
const ThemeContext = createContext<Theme | null>(null);

/** Props of `ThemeProvider`. */
export interface ThemeProviderProps {
  /** A fixed scheme (tests, previews); the phone's setting otherwise. */
  readonly scheme?: ColorScheme;
  /** The app. */
  readonly children: ReactNode;
}

/**
 * Provides the theme: the phone's light or dark setting and the language from `I18nProvider`,
 * which must be above it.
 *
 * @param props - The optional fixed scheme and the app.
 * @returns The provider.
 * @see useTheme - reads it.
 */
export function ThemeProvider({ scheme, children }: ThemeProviderProps): React.JSX.Element {
  const phone = useColorScheme();
  const { locale } = useI18n();
  const current: ColorScheme = scheme ?? (phone === 'dark' ? 'dark' : 'light');
  const theme = useMemo<Theme>(
    () => ({
      scheme: current,
      colors: NATIVE_TOKENS.colors[current],
      text: (name) => buildTextStyle(name, locale),
      space: NATIVE_TOKENS.space,
      radius: NATIVE_TOKENS.radius,
    }),
    [current, locale],
  );
  return <ThemeContext value={theme}>{children}</ThemeContext>;
}

/**
 * Reads the theme.
 *
 * @returns The theme of the nearest `ThemeProvider`.
 * @throws Error when there is none above.
 */
export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme needs a ThemeProvider above it.');
  return theme;
}
