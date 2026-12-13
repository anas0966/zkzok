/**
 * The product editor's translations and market prices in the admin GraphQL API (P2-05,
 * screens 18b and 18c). Option and image translations are stored as maps (by option id, value
 * and image id); GraphQL shows them as lists so clients need no dynamic keys. Reading needs
 * `products: view`, changing `products: edit`; the services check again themselves.
 * @module catalog
 */
import type { ObjectRef } from '@pothos/core';
import { builder, requireViewer, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import { CountryEnum, CurrencyEnum, LanguageEnum, runStoreAudited } from '../stores/index.ts';
import { findProduct } from './service.ts';
import type { ProductDetails, ProductTranslation, VariantMarketPrice } from './access.ts';
import type { ProductTranslationInput } from './inputs.ts';
import { saveVariantMarketPrices } from './market-prices.ts';
import { deleteProductTranslation, saveProductTranslation } from './translations.ts';

/** One option's translated name and values, as GraphQL lists it. */
interface OptionTranslationItem {
  readonly optionId: string;
  readonly name: string | null;
  readonly values: readonly { readonly value: string; readonly translation: string }[];
}

const ValueTranslationType = builder
  .objectRef<OptionTranslationItem['values'][number]>('OptionValueTranslation')
  .implement({
    fields: (t) => ({
      value: t.exposeString('value', { description: 'The value in the default language.' }),
      translation: t.exposeString('translation'),
    }),
  });

const OptionTranslationType = builder
  .objectRef<OptionTranslationItem>('OptionTranslation')
  .implement({
    fields: (t) => ({
      optionId: t.exposeID('optionId'),
      name: t.exposeString('name', { nullable: true }),
      values: t.field({ type: [ValueTranslationType], resolve: (option) => option.values }),
    }),
  });

const MediaAltTranslationType = builder
  .objectRef<{ readonly mediaId: string; readonly alt: string }>('MediaAltTranslation')
  .implement({
    fields: (t) => ({ mediaId: t.exposeID('mediaId'), alt: t.exposeString('alt') }),
  });

const ProductTranslationType = builder
  .objectRef<ProductTranslation>('ProductTranslation')
  .implement({
    description: 'A product’s texts in one of the store’s other languages.',
    fields: (t) => ({
      locale: t.field({ type: LanguageEnum, resolve: (translation) => translation.locale }),
      title: t.exposeString('title', { nullable: true }),
      descriptionHtml: t.exposeString('descriptionHtml', { nullable: true }),
      seoTitle: t.exposeString('seoTitle', { nullable: true }),
      seoDescription: t.exposeString('seoDescription', { nullable: true }),
      options: t.field({
        type: [OptionTranslationType],
        resolve: (translation) => listOptionTranslations(translation),
      }),
      mediaAlt: t.field({
        type: [MediaAltTranslationType],
        resolve: (translation) =>
          Object.entries(translation.mediaAlt).map(([mediaId, alt]) => ({ mediaId, alt })),
      }),
      updatedAt: t.field({ type: 'DateTime', resolve: (translation) => translation.updatedAt }),
    }),
  });

const VariantMarketPriceType = builder
  .objectRef<VariantMarketPrice>('VariantMarketPrice')
  .implement({
    description: 'A variant’s fixed price in one of the store’s markets, in its currency.',
    fields: (t) => ({
      variantId: t.exposeID('variantId'),
      market: t.field({ type: CountryEnum, resolve: (price) => price.market }),
      currency: t.field({ type: CurrencyEnum, resolve: (price) => price.currency }),
      priceMinor: t.field({ type: 'MinorAmount', resolve: (price) => price.priceMinor }),
      compareAtPriceMinor: t.field({
        type: 'MinorAmount',
        nullable: true,
        resolve: (price) => price.compareAtPriceMinor,
      }),
    }),
  });

const ValueTranslationInput = builder.inputType('OptionValueTranslationInput', {
  fields: (t) => ({
    value: t.string({ required: true }),
    translation: t.string({ required: true }),
  }),
});

const OptionTranslationInput = builder.inputType('OptionTranslationInput', {
  fields: (t) => ({
    optionId: t.id({ required: true }),
    name: t.string(),
    values: t.field({ type: [ValueTranslationInput] }),
  }),
});

const MediaAltTranslationInput = builder.inputType('MediaAltTranslationInput', {
  fields: (t) => ({ mediaId: t.id({ required: true }), alt: t.string({ required: true }) }),
});

const ProductTranslationInputType = builder.inputType('ProductTranslationInput', {
  fields: (t) => ({
    locale: t.field({ type: LanguageEnum, required: true }),
    title: t.string(),
    descriptionHtml: t.string(),
    seoTitle: t.string(),
    seoDescription: t.string(),
    options: t.field({ type: [OptionTranslationInput] }),
    mediaAlt: t.field({ type: [MediaAltTranslationInput] }),
  }),
});

const VariantMarketPriceInputType = builder.inputType('VariantMarketPriceInput', {
  fields: (t) => ({
    variantId: t.id({ required: true }),
    market: t.field({ type: CountryEnum, required: true }),
    priceMinor: t.field({ type: 'MinorAmount', required: true }),
    compareAtPriceMinor: t.field({ type: 'MinorAmount' }),
  }),
});

/**
 * Lists a stored translation's option map as GraphQL shows it.
 *
 * @param translation - The stored translation.
 * @returns One item per translated option, its values in stored order.
 * @see convertTranslationInput - the way back.
 */
function listOptionTranslations(translation: ProductTranslation): OptionTranslationItem[] {
  return Object.entries(translation.options).map(([optionId, option]) => ({
    optionId,
    name: option.name ?? null,
    values: Object.entries(option.values ?? {}).map(([value, translated]) => ({
      value,
      translation: translated,
    })),
  }));
}

/**
 * Turns the GraphQL translation input (lists) into the service's input (maps). Empty option
 * names and value translations are left out (the default language shows); a repeated option,
 * value or image keeps its last entry.
 *
 * @param input - The input as GraphQL parsed it.
 * @returns The service input.
 * @see listOptionTranslations - the way out.
 */
function convertTranslationInput(
  input: typeof ProductTranslationInputType.$inferInput,
): ProductTranslationInput {
  // Built with fromEntries (own properties only), so an id like `__proto__` cannot reach the
  // object's prototype before validation refuses it.
  const options = Object.fromEntries(
    (input.options ?? []).map((option) => [
      option.optionId,
      {
        ...(option.name ? { name: option.name } : {}),
        ...(option.values
          ? {
              values: Object.fromEntries(
                option.values
                  .filter((value) => value.translation.trim().length > 0)
                  .map((value) => [value.value, value.translation]),
              ),
            }
          : {}),
      },
    ]),
  );
  return {
    locale: input.locale,
    title: input.title ?? null,
    descriptionHtml: input.descriptionHtml ?? null,
    seoTitle: input.seoTitle ?? null,
    seoDescription: input.seoDescription ?? null,
    options,
    mediaAlt: Object.fromEntries((input.mediaAlt ?? []).map((item) => [item.mediaId, item.alt])),
  };
}

/**
 * Registers translations and market prices: the `Product` fields that read them and the
 * mutations that save them.
 *
 * @param productType - The `Product` type, to add the fields to.
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see registerCatalogGraphql - which calls it.
 */
export function registerProductLocalizationGraphql(
  productType: ObjectRef<typeof builder.$inferSchemaTypes, ProductDetails>,
): void {
  builder.objectFields(productType, (t) => ({
    translations: t.field({
      type: [ProductTranslationType],
      resolve: ({ translations }) => translations,
    }),
    marketPrices: t.field({
      type: [VariantMarketPriceType],
      resolve: ({ marketPrices }) => marketPrices,
    }),
  }));

  builder.mutationFields((t) => {
    const readEditScope = (_root: unknown, { storeId }: { storeId: string | number }) => ({
      storeAccess: { id: String(storeId), area: 'products' as const, access: 'edit' as const },
    });
    return {
      saveProductTranslation: t.field({
        type: ProductTranslationType,
        description: 'Screen 18b: replaces a product’s texts in one of the store’s languages.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          productId: t.arg.id({ required: true }),
          input: t.arg({ type: ProductTranslationInputType, required: true }),
        },
        resolve: (_root, { storeId, productId, input }, context) => {
          const signedIn = requireViewer(context);
          return saveProductTranslation(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            productId,
            convertTranslationInput(input),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      deleteProductTranslation: t.boolean({
        description: 'Removes a product’s translation; true when there was one.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          productId: t.arg.id({ required: true }),
          locale: t.arg({ type: LanguageEnum, required: true }),
        },
        resolve: (_root, { storeId, productId, locale }, context) => {
          const signedIn = requireViewer(context);
          return deleteProductTranslation(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            productId,
            locale,
          ).catch(rethrowAsGraphqlError);
        },
      }),
      saveVariantMarketPrices: t.field({
        type: [VariantMarketPriceType],
        description: 'Screen 18c: replaces every fixed market price of a product.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          productId: t.arg.id({ required: true }),
          prices: t.arg({ type: [VariantMarketPriceInputType], required: true }),
        },
        resolve: async (_root, { storeId, productId, prices }, context) => {
          const { saved } = await runStoreAudited(
            context,
            storeId,
            async (client, userId) => ({
              saved: await saveVariantMarketPrices(
                client,
                userId,
                storeId,
                productId,
                prices.map((price) => ({
                  variantId: price.variantId,
                  market: price.market,
                  priceMinor: price.priceMinor,
                  compareAtPriceMinor: price.compareAtPriceMinor ?? null,
                })),
              ),
              product: await findProduct(client, userId, storeId, productId),
            }),
            ({ product, saved: kept }) => ({
              action: 'product.marketPricesChanged',
              details: { productTitle: product.product.title, count: kept.length },
            }),
          );
          return saved;
        },
      }),
    };
  });
}
