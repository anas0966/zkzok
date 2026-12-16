/**
 * Admin catalogs: the shared product messages plus the admin's own, per language. Only the
 * language in use is downloaded (P1-11); the other arrives on the first switch.
 * @module admin
 */
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n';
import { loadScopeCatalog } from '@zkzok/i18n/react';
import type sharedEn from '@zkzok/i18n/messages/en.json';
import type activityEn from '../messages/activity/en.json';
import type adminEn from '../messages/en.json';
import type inventoryEn from '../messages/inventory/en.json';
import type productsEn from '../messages/products/en.json';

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

/** The products section's keys (screens 15, 18, 18b, 18c), on top of the admin's. */
export type ProductCatalog = AdminCatalog & typeof productsEn;

/**
 * Loads one language's products-section messages. They ship with the product routes, not
 * the first page (P2-05: keeps the first load under its 200 KB budget, `pnpm budget`).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see I18nScope - adds them to the translator under the product routes.
 */
export async function loadProductCatalog(locale: SupportedLocale): Promise<typeof productsEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/products/ar.json')
      : await import('../messages/products/en.json');
  return messages.default;
}

/** The inventory screens' keys (11, 44, 87, 88), on top of the admin's. */
export type InventoryCatalog = AdminCatalog & typeof inventoryEn;

/**
 * Loads one language's inventory messages, with the inventory routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadProductCatalog - the products section's.
 */
export async function loadInventoryCatalog(locale: SupportedLocale): Promise<typeof inventoryEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/inventory/ar.json')
      : await import('../messages/inventory/en.json');
  return messages.default;
}

/** The activity log's keys (screen 86 and the recent activity card), on top of the admin's. */
export type ActivityCatalog = AdminCatalog & typeof activityEn;

/**
 * Loads one language's activity-log messages, with the log's screens (P2-11: they left the
 * first page's catalog, which only needs the log's title).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadProductCatalog - the products section's.
 */
export async function loadActivityCatalog(locale: SupportedLocale): Promise<typeof activityEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/activity/ar.json')
      : await import('../messages/activity/en.json');
  return messages.default;
}

/**
 * Starts fetching a section's messages, in the language the page shows, alongside the code
 * of the route that needs them (P2-13): they then arrive together, and the screen's data
 * requests are not held back waiting for them.
 *
 * @param loadCatalog - The section's loader (`loadProductCatalog`…).
 * @param page - The route's code being fetched.
 * @returns The route's code, unchanged.
 * @see loadScopeCatalog - the shared fetch the section's `I18nScope` then reads.
 */
export function loadSectionMessagesEarly<T>(
  loadCatalog: (locale: SupportedLocale) => Promise<Record<string, string>>,
  page: Promise<T>,
): Promise<T> {
  const locale = document.documentElement.lang;
  if (isSupportedLocale(locale)) {
    // A failure is left to the section's scope, which fetches again and reports it.
    loadScopeCatalog(loadCatalog, locale).catch(() => undefined);
  }
  return page;
}
