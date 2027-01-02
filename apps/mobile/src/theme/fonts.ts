/**
 * The design's typefaces on the phone (P6-03): Inter for English and Noto Sans Arabic for
 * Arabic, one file per weight (a native app picks a weight by its file, not by `fontWeight`).
 * @module mobile
 */
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { NotoSansArabic_400Regular } from '@expo-google-fonts/noto-sans-arabic/400Regular';
import { NotoSansArabic_500Medium } from '@expo-google-fonts/noto-sans-arabic/500Medium';
import { NotoSansArabic_600SemiBold } from '@expo-google-fonts/noto-sans-arabic/600SemiBold';
import { NotoSansArabic_700Bold } from '@expo-google-fonts/noto-sans-arabic/700Bold';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { useFonts } from 'expo-font';

/** The weights the design's text styles use. */
const WEIGHT_NAMES = {
  '400': '400Regular',
  '500': '500Medium',
  '600': '600SemiBold',
  '700': '700Bold',
} as const;

/** A weight the design uses. */
export type FontWeight = keyof typeof WEIGHT_NAMES;

/** Each language's family, as the font files are named. */
const FAMILIES: Readonly<Record<SupportedLocale, string>> = { en: 'Inter', ar: 'NotoSansArabic' };

/** The files the app loads, by the family names the text styles use. */
const FONT_FILES = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  NotoSansArabic_400Regular,
  NotoSansArabic_500Medium,
  NotoSansArabic_600SemiBold,
  NotoSansArabic_700Bold,
};

/**
 * Names the font file a language and weight use; an unknown weight falls back to regular.
 *
 * @param locale - The language shown.
 * @param weight - The text style's weight.
 * @returns The family name, e.g. `NotoSansArabic_600SemiBold`.
 */
export function readFontFamily(locale: SupportedLocale, weight: string): string {
  const name = weight in WEIGHT_NAMES ? WEIGHT_NAMES[weight as FontWeight] : WEIGHT_NAMES['400'];
  return `${FAMILIES[locale]}_${name}`;
}

/**
 * Loads the design's fonts. A file that fails to load leaves the phone's own font in its place,
 * so the app still opens.
 *
 * @returns True once the fonts are ready, or failed.
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FONT_FILES);
  return loaded || error !== null;
}
