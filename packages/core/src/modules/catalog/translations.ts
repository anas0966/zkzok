/**
 * A product's texts in the store's other languages (P2-02, ADR-0016).
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { STOREFRONT_LANGUAGES, type Store, type StorefrontLanguage } from '../stores/index.ts';
import {
  CatalogError,
  requireCatalogAccess,
  requireProductDetails,
  type ProductTranslation,
} from './access.ts';
import { TRANSLATION_INPUT, parseCatalogInput, type ProductTranslationInput } from './inputs.ts';
import { productTranslations, type OptionTranslations } from './schema.ts';

/**
 * Saves a product's texts in one of the store's other languages (replacing that language's
 * translation). Option translations are kept only for this product's options and values, and
 * image alternative text only for its images (empty texts are dropped).
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs products: edit).
 * @param storeId - The store.
 * @param productId - The product.
 * @param input - The language and its texts.
 * @returns The saved translation.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`locale` when not
 *   one of the store's other languages; `options.<id>` for an unknown option or value, `mediaAlt.<id>` for an image not on the product).
 * @see deleteProductTranslation - removing it.
 */
export async function saveProductTranslation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
  input: ProductTranslationInput,
): Promise<ProductTranslation> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(TRANSLATION_INPUT, input);
  assertTranslatableLocale(scope.store, parsed.locale);
  return runInTenantContext(client, scope.context, async (tx) => {
    const { options, media } = await requireProductDetails(tx, productId);
    const optionTranslations: OptionTranslations = {};
    for (const [optionId, translated] of Object.entries(parsed.options)) {
      const option = options.find((candidate) => candidate.id === optionId);
      const unknownValue = Object.keys(translated.values ?? {}).find(
        (value) => !option?.values.includes(value),
      );
      if (!option || unknownValue !== undefined) {
        throw new CatalogError('VALIDATION', `options.${optionId}`);
      }
      optionTranslations[optionId] = {
        ...(translated.name === undefined ? {} : { name: translated.name }),
        ...(translated.values === undefined ? {} : { values: translated.values }),
      };
    }
    const imageIds = new Set(media.map((image) => image.id));
    const mediaAlt: Record<string, string> = {};
    for (const [mediaId, alt] of Object.entries(parsed.mediaAlt)) {
      if (!imageIds.has(mediaId)) throw new CatalogError('VALIDATION', `mediaAlt.${mediaId}`);
      if (alt.length > 0) mediaAlt[mediaId] = alt;
    }
    const columns = {
      title: parsed.title,
      descriptionHtml: parsed.descriptionHtml,
      seoTitle: parsed.seoTitle,
      seoDescription: parsed.seoDescription,
      options: optionTranslations,
      mediaAlt,
      updatedAt: new Date(),
    };
    const [saved] = await tx
      .insert(productTranslations)
      .values({ ...columns, storeId, productId, locale: parsed.locale })
      .onConflictDoUpdate({
        target: [productTranslations.productId, productTranslations.locale],
        set: columns,
      })
      .returning();
    if (!saved) throw new Error('Translation was not saved.');
    return saved;
  });
}

/**
 * Refuses a translation in a language the store does not offer, or in its default language
 * (whose texts are the product's own).
 *
 * @param store - The store.
 * @param locale - The language.
 * @returns Nothing.
 * @throws CatalogError `VALIDATION` on `locale`.
 */
function assertTranslatableLocale(store: Store, locale: StorefrontLanguage): void {
  if (!store.languages.includes(locale) || store.defaultLanguage === locale) {
    throw new CatalogError('VALIDATION', 'locale');
  }
}

/**
 * Removes a product's translation in one language.
 *
 * @param client - The database client.
 * @param userId - Who removes it (needs products: edit).
 * @param storeId - The store.
 * @param productId - The product.
 * @param locale - The language.
 * @returns True when a translation was removed.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function deleteProductTranslation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
  locale: StorefrontLanguage,
): Promise<boolean> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const language = parseCatalogInput(z.enum(STOREFRONT_LANGUAGES), locale);
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireProductDetails(tx, productId);
    const removed = await tx
      .delete(productTranslations)
      .where(
        and(eq(productTranslations.productId, productId), eq(productTranslations.locale, language)),
      )
      .returning({ locale: productTranslations.locale });
    return removed.length > 0;
  });
}
