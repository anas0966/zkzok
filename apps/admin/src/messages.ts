/**
 * Admin catalogs: the shared product messages plus the admin's own, per language. Only the
 * language in use is downloaded (P1-11); the other arrives on the first switch.
 * @module admin
 */
import type { SupportedLocale } from '@zkzok/i18n';
import type sharedEn from '@zkzok/i18n/messages/en.json';
import type adminEn from '../messages/en.json';

/** Every key the admin can translate; English is the reference. */
export type AdminCatalog = typeof sharedEn & typeof adminEn;

/**
 * Loads one language's catalog: the shared messages merged with the admin's own.
 *
 * @param locale - The language.
 * @returns Its merged catalog.
 * @see I18nProvider - calls it on a language switch.
 */
export async function loadAdminCatalog(locale: SupportedLocale): Promise<AdminCatalog> {
  const [shared, admin] =
    locale === 'ar'
      ? await Promise.all([import('@zkzok/i18n/messages/ar.json'), import('../messages/ar.json')])
      : await Promise.all([import('@zkzok/i18n/messages/en.json'), import('../messages/en.json')]);
  return { ...shared.default, ...admin.default };
}
