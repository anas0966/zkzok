/**
 * Public entry of the catalog module (P2-02): products, their options and variants,
 * translations and market prices. The pure rules also have a dependency-free entry for the
 * browser: `@zkzok/core/catalog/rules`.
 * @module catalog
 */
export { sanitizeRichText } from './rich-text.ts';
export * from './rules.ts';
export {
  productOptions,
  productTranslations,
  products,
  productVariants,
  variantMarketPrices,
  productMedia,
  type OptionTranslations,
} from './schema.ts';
export {
  CatalogError,
  type CatalogErrorCode,
  type Product,
  type ProductDetails,
  type ProductImage,
  type ProductOption,
  type ProductTranslation,
  type ProductVariant,
  type VariantMarketPrice,
} from './access.ts';
export type {
  ProductInput,
  ProductListQuery,
  ProductTranslationInput,
  VariantMarketPriceInput,
} from './inputs.ts';
export { registerCatalogGraphql } from './graphql.ts';
export { saveVariantMarketPrices } from './market-prices.ts';
export { setProductMedia, type ProductMediaInput } from './media.ts';
export {
  createProduct,
  deleteProducts,
  findProduct,
  listCatalogFacets,
  listProducts,
  setProductsStatus,
  updateProduct,
  type CatalogFacets,
  type ProductListItem,
  type ProductListPage,
} from './service.ts';
export { deleteProductTranslation, saveProductTranslation } from './translations.ts';
