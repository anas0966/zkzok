/**
 * Public entry of the online-store module (P3-03): the store's published data, read without
 * a person in the public store context, shaped for the theme. The storefront Worker reads it
 * through the API's internal routes.
 * @module online-store
 */
export * from './rules.ts';
export {
  findOnlineStoreCollection,
  findOnlineStoreProduct,
  listOnlineStoreCollections,
  listOnlineStoreProducts,
  OnlineStoreError,
  type OnlineStoreErrorCode,
  readOnlineStore,
  type OnlineStoreDependencies,
  type ProductListRequest,
  type ShopperChoice,
  type StorefrontCollection,
  type StorefrontOption,
  type StorefrontProduct,
  type StorefrontProductCard,
  type StorefrontProductPage,
  type StorefrontStore,
  type StorefrontVariant,
} from './service.ts';
