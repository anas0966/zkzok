/**
 * Admin catalogs: the shared product messages plus the admin's own, per language.
 * @module admin
 */
import sharedAr from '@zkzok/i18n/messages/ar.json' with { type: 'json' };
import sharedEn from '@zkzok/i18n/messages/en.json' with { type: 'json' };
import type { SupportedLocale } from '@zkzok/i18n';
import adminAr from '../messages/ar.json' with { type: 'json' };
import adminEn from '../messages/en.json' with { type: 'json' };

/** Every key the admin can translate; English is the reference. */
export type AdminCatalog = typeof sharedEn & typeof adminEn;

/** Merged catalogs per language. */
export const ADMIN_CATALOGS: Readonly<Record<SupportedLocale, AdminCatalog>> = {
  en: { ...sharedEn, ...adminEn },
  ar: { ...sharedAr, ...adminAr },
};
