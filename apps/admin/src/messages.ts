/**
 * Admin catalogs: the shared product messages plus the admin's own, per language. Only the
 * language in use is downloaded (P1-11); the other arrives on the first switch.
 * @module admin
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import type sharedEn from '@zkzok/i18n/messages/en.json';
import type activityEn from '../messages/activity/en.json';
import type appsEn from '../messages/apps/en.json';
import type adminEn from '../messages/en.json';
import type inventoryEn from '../messages/inventory/en.json';
import type onlineStoreEn from '../messages/online-store/en.json';
import type billingEn from '../messages/billing/en.json';
import type domainsEn from '../messages/domains/en.json';
import type notificationsEn from '../messages/notifications/en.json';
import type customersEn from '../messages/customers/en.json';
import type ordersEn from '../messages/orders/en.json';
import type salesEn from '../messages/sales/en.json';
import type verificationEn from '../messages/verification/en.json';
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

/** The online store's keys (screens 93 and 19, P3-06), on top of the admin's. */
export type OnlineStoreCatalog = AdminCatalog & typeof onlineStoreEn;

/**
 * Loads one language's online store messages, with its routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadProductCatalog - the products section's.
 */
export async function loadOnlineStoreCatalog(
  locale: SupportedLocale,
): Promise<typeof onlineStoreEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/online-store/ar.json')
      : await import('../messages/online-store/en.json');
  return messages.default;
}

/** The domains screen's keys (screen 46, P3-08b), on top of the admin's. */
export type DomainsCatalog = AdminCatalog & typeof domainsEn;

/**
 * Loads one language's domains messages, with the screen's route (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadOnlineStoreCatalog - the online store's.
 */
export async function loadDomainsCatalog(locale: SupportedLocale): Promise<typeof domainsEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/domains/ar.json')
      : await import('../messages/domains/en.json');
  return messages.default;
}

/** The billing screens' keys (39 and 92, P5-12), on top of the admin's. */
export type BillingCatalog = AdminCatalog & typeof billingEn;

/**
 * Loads one language's billing messages, with the screens' routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadDomainsCatalog - the domains'.
 */
export async function loadBillingCatalog(locale: SupportedLocale): Promise<typeof billingEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/billing/ar.json')
      : await import('../messages/billing/en.json');
  return messages.default;
}

/** The notifications screen's keys (screen 47, P4-09b), on top of the admin's. */
export type NotificationsCatalog = AdminCatalog & typeof notificationsEn;

/**
 * Loads one language's notifications messages, with the screen's route (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadDomainsCatalog - the domains'.
 */
export async function loadNotificationsCatalog(
  locale: SupportedLocale,
): Promise<typeof notificationsEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/notifications/ar.json')
      : await import('../messages/notifications/en.json');
  return messages.default;
}

/** The apps screens' keys (screens 24, 25 and 108, P5-02), on top of the admin's. */
export type AppsCatalog = AdminCatalog & typeof appsEn;

/**
 * Loads one language's apps messages, with the screens' route (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadNotificationsCatalog - the notifications'.
 */
export async function loadAppsCatalog(locale: SupportedLocale): Promise<typeof appsEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/apps/ar.json')
      : await import('../messages/apps/en.json');
  return messages.default;
}

/** The verification screens' keys (screens 150–158, P5-03b), on top of the admin's. */
export type VerificationCatalog = AdminCatalog & typeof verificationEn;

/**
 * Loads one language's verification messages, with the screens' routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadSalesCatalog - the payments screen's, which links here.
 */
export async function loadVerificationCatalog(
  locale: SupportedLocale,
): Promise<typeof verificationEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/verification/ar.json')
      : await import('../messages/verification/en.json');
  return messages.default;
}

/** The sales settings' keys (screens 40 and 41, P4-03b), on top of the admin's. */
export type SalesCatalog = AdminCatalog & typeof salesEn;

/**
 * Loads one language's sales settings messages, with their routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadDomainsCatalog - the domains'.
 */
export async function loadSalesCatalog(locale: SupportedLocale): Promise<typeof salesEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/sales/ar.json')
      : await import('../messages/sales/en.json');
  return messages.default;
}

/** The orders' keys (screens 14 and 17, P4-06b), on top of the admin's. */
export type OrdersCatalog = AdminCatalog & typeof ordersEn;

/**
 * Loads one language's orders messages, with their routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadSalesCatalog - the sales settings'.
 */
export async function loadOrdersCatalog(locale: SupportedLocale): Promise<typeof ordersEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/orders/ar.json')
      : await import('../messages/orders/en.json');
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

/** The customers' keys (screens 20, 21, P4-08b), on top of the orders' (their orders show). */
export type CustomersCatalog = OrdersCatalog & typeof customersEn;

/**
 * Loads one language's customers messages, with their routes (not the first page).
 *
 * @param locale - The language.
 * @returns The section's messages.
 * @see loadOrdersCatalog - the orders' (loaded around them).
 */
export async function loadCustomersCatalog(locale: SupportedLocale): Promise<typeof customersEn> {
  const messages =
    locale === 'ar'
      ? await import('../messages/customers/ar.json')
      : await import('../messages/customers/en.json');
  return messages.default;
}
