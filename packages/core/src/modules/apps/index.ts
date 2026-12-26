/**
 * The apps module (P5-02): the App Store's catalog of the platform's own payment and shipping
 * apps, and their installation in a store with the access its owner approved.
 * @module apps
 */
export {
  APP_CATALOG,
  APP_CATEGORIES,
  findAppListing,
  listMissingAppAccess,
  type AppAccess,
  type AppCategory,
  type AppListing,
  type AppPlan,
} from './catalog.ts';
export { AppError, type AppErrorCode } from './errors.ts';
export {
  approveStoreAppAccess,
  addStoreApp,
  listApprovedStoreAppIds,
  listStoreApps,
  removeStoreApp,
  type StoreAppInstallation,
  type StoreAppRecord,
} from './installs.ts';
export { storeApps } from './schema.ts';
export { registerAppsGraphql } from './graphql.ts';
