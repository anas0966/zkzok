/**
 * The phone's language and the layout direction that goes with it (P6-01).
 * @module mobile
 */
import { getTextDirection, resolveLocale, type SupportedLocale } from '@zkzok/i18n/locales';
import { getLocales } from 'expo-localization';
import { I18nManager, Platform } from 'react-native';

/**
 * Picks the app's language from the phone's preferred languages, in order; Arabic when none
 * is supported, as on the web.
 *
 * @returns The language.
 * @see resolveLocale - the same choice the web makes from Accept-Language.
 */
export function resolveDeviceLocale(): SupportedLocale {
  return resolveLocale(getLocales().map((locale) => locale.languageTag));
}

/**
 * Sets the native layout direction for a language. React Native mirrors the layout only from
 * the next start, so the answer says whether one is needed; the web target takes its direction
 * from the document instead.
 *
 * @param locale - The language.
 * @returns True when the running layout still has the other direction.
 * @see getTextDirection - the language's direction.
 */
export function applyLayoutDirection(locale: SupportedLocale): boolean {
  if (Platform.OS === 'web') return false;
  const rtl = getTextDirection(locale) === 'rtl';
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(rtl);
  return I18nManager.isRTL !== rtl;
}
