/**
 * Public entry of the stores module. The catalogs and subdomain rules also have their own
 * dependency-free entries for the browser: `@zkzok/core/stores/catalog` and
 * `@zkzok/core/stores/subdomain`.
 * @module stores
 */
export * from './catalog.ts';
export { registerStoreGraphql } from './graphql.ts';
export { SETUP_STEPS, stores, storeSubdomains, type SetupStep } from './schema.ts';
export {
  StoreSetupError,
  checkSubdomainAvailability,
  chooseStorePlan,
  createStore,
  findUserStore,
  findUserStoreAccount,
  listUserStores,
  updateStoreDetails,
  updateStoreMarkets,
  type Store,
  type StoreDetailsInput,
  type StoreMarketsInput,
  type StorePlanInput,
  type StoreSetupErrorCode,
} from './service.ts';
export {
  SUBDOMAIN_MAX_LENGTH,
  SUBDOMAIN_MIN_LENGTH,
  findSubdomainProblem,
  normalizeSubdomain,
  suggestSubdomain,
  type SubdomainProblem,
} from './subdomain.ts';
