/**
 * The phone app's catalogs: the shared product messages plus the app's own, per language.
 * Both languages ship in the app (a few kilobytes), so a switch needs no download.
 * @module mobile
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import sharedAr from '@zkzok/i18n/messages/ar.json';
import sharedEn from '@zkzok/i18n/messages/en.json';
import mobileAr from '../../messages/ar.json';
import mobileEn from '../../messages/en.json';

/** Every key the app can translate; English is the reference. */
export type MobileCatalog = typeof sharedEn & typeof mobileEn;

/** Both languages' catalogs, merged once. */
export const MOBILE_CATALOGS: Readonly<Record<SupportedLocale, MobileCatalog>> = {
  en: { ...sharedEn, ...mobileEn },
  ar: { ...sharedAr, ...mobileAr },
};
