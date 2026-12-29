/**
 * Public entry of the catalog module (P2-02): products, their options and variants,
 * translations and market prices, and collections (P2-06). The pure rules also have a
 * dependency-free entry for the browser: `@zkzok/core/catalog/rules`.
 * @module catalog
 */
export { sanitizeRichText } from './rich-text.ts';
// What a search engine is asked, and the products it holds (P5-11, ADR-0034).
export {
  listProductSearchDocuments,
  listStoreProductIds,
  type ProductSearch,
  type ProductSearchDocument,
  type ProductSearchScope,
} from './search-port.ts';
export { listLinkTargets, type LinkTarget, type LinkTargets } from './link-targets.ts';
export {
  escapeLikePattern,
  findFreeHandle,
  matchSearchText,
  registerHandleChangeListener,
  type HandleChange,
  type HandleChangeListener,
  type HandleTable,
} from './service.ts';
export * from './rules.ts';
export {
  productOptions,
  productTranslations,
  products,
  productVariants,
  variantMarketPrices,
  productMedia,
  collections,
  collectionProducts,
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
  CollectionInput,
  CollectionRulesInput,
  ProductInput,
  ProductListQuery,
  ProductTranslationInput,
  VariantMarketPriceInput,
  VariantPricesInput,
} from './inputs.ts';
export {
  buildCollectionFilter,
  buildCollectionMembershipFilter,
  buildConditionFilter,
  createCollection,
  deleteCollections,
  findStoreCollection,
  listCollections,
  listMatchingProducts,
  registerProductStockSource,
  setCollectionsPublished,
  updateCollection,
  type Collection,
  type CollectionDetails,
  type CollectionListItem,
  type CollectionPreview,
  type CollectionProduct,
  type ProductStockSource,
} from './collections.ts';
export { MediaImageType, registerCatalogGraphql } from './graphql.ts';
export { saveVariantMarketPrices } from './market-prices.ts';
export { setProductMedia, type ProductMediaInput } from './media.ts';
export {
  createProduct,
  deleteProducts,
  findProduct,
  listCatalogFacets,
  listProducts,
  listUsedMediaIds,
  setProductsStatus,
  updateProduct,
  type CatalogDeletion,
  type CatalogFacets,
  type ProductListItem,
  type ProductListPage,
} from './service.ts';
export { deleteProductTranslation, saveProductTranslation } from './translations.ts';
export {
  findVariantsBySku,
  listStoreVariants,
  listVariantSummaries,
  updateVariantPrices,
  type StoreVariantFilter,
  type VariantSummary,
} from './variants.ts';
export {
  findPublishedProduct,
  findVisibleCollection,
  listProductTitleTranslations,
  listPublishedProducts,
  listPublishedVariants,
  listPublishedVariantProducts,
  listVariantMarketPrices,
  listVisibleCollections,
  listVisibleCollectionPaths,
  listPublishedProductPaths,
  type PublishedPath,
  type PublishedProductQuery,
  type PublishedProductRow,
  type PublishedVariantRow,
  type VisibleCollection,
} from './public-reads.ts';
export {
  listOptionNameTranslations,
  listPublishedProductFacets,
  type OptionNameTranslations,
  type ProductFacets,
  type ProductFilters,
  type ShownPriceMarket,
} from './filters.ts';
