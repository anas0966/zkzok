/**
 * Gallery catalogs: the shared product messages plus the gallery's own, per language.
 * @module ui-gallery
 */
import sharedAr from '@zkzok/i18n/messages/ar.json' with { type: 'json' };
import sharedEn from '@zkzok/i18n/messages/en.json' with { type: 'json' };
import type { SupportedLocale } from '@zkzok/i18n';
import galleryAr from './messages/ar.json' with { type: 'json' };
import galleryEn from './messages/en.json' with { type: 'json' };

/** Every key the gallery can translate; English is the reference. */
export type GalleryCatalog = typeof sharedEn & typeof galleryEn;

/** Merged catalogs per language. */
export const GALLERY_CATALOGS: Readonly<Record<SupportedLocale, GalleryCatalog>> = {
  en: { ...sharedEn, ...galleryEn },
  ar: { ...sharedAr, ...galleryAr },
};
