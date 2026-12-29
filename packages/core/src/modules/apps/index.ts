/**
 * The apps module (P5-02): the App Store's catalog of the platform's own payment and shipping
 * apps, their installation in a store with the access its owner approved, and their connection with
 * the merchant's keys (ADR-0032).
 * @module apps
 */
export {
  APP_CATALOG,
  APP_CATEGORIES,
  APP_CONNECTION_STATUSES,
  findAppListing,
  listMissingAppAccess,
  type AppAccess,
  type AppCategory,
  type AppConnectionStatus,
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
export {
  buildAppWebhookUrl,
  checkAppConnection,
  connectApp,
  disconnectApp,
  listAppConnections,
  listStoreAppConnectionRecords,
  readAppConnection,
  readStoreAppConnection,
  recordAppConnectionEvent,
  type AppConnectInput,
  type AppConnectionDependencies,
  type AppConnectionRecord,
  type AppConnectionView,
  type AppConnectorRegistry,
} from './connections.ts';
export { appConnections, createAppEventColumns, storeApps } from './schema.ts';
export { registerAppsGraphql } from './graphql.ts';
export {
  AppConnectionType,
  AppModeEnum,
  readAppConnectionDependencies,
  registerAppConnectionsGraphql,
} from './connections-graphql.ts';
