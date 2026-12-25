/**
 * GraphQL operations of the apps screens (Figma 24, 25, 108; P5-02), typed from the API's
 * schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

const APP_INSTALLATION_FIELDS = parseGraphql(`
  fragment AppInstallationFields on AppInstallation {
    appId planId installedAt accessApprovedAt
    grantedAccess { area level }
    missingAccess { area level }
  }
`);

const STORE_APPS = parseGraphql(
  `
  query StoreApps($storeId: ID!) {
    storeApps(storeId: $storeId) {
      listing { id name category access { area level } plans { id monthlyPriceUsd } }
      installation { ...AppInstallationFields }
    }
  }
`,
  [APP_INSTALLATION_FIELDS],
);

const INSTALL_APP = parseGraphql(
  `
  mutation InstallApp($storeId: ID!, $appId: ID!, $planId: ID!) {
    installApp(storeId: $storeId, appId: $appId, planId: $planId) { ...AppInstallationFields }
  }
`,
  [APP_INSTALLATION_FIELDS],
);

const UNINSTALL_APP = parseGraphql(`
  mutation UninstallApp($storeId: ID!, $appId: ID!) {
    uninstallApp(storeId: $storeId, appId: $appId)
  }
`);

const APPROVE_APP_ACCESS = parseGraphql(
  `
  mutation ApproveAppAccess($storeId: ID!, $appId: ID!) {
    approveAppAccess(storeId: $storeId, appId: $appId) { ...AppInstallationFields }
  }
`,
  [APP_INSTALLATION_FIELDS],
);

/** An app of the catalog with its installation in the store, if any. */
export type StoreAppEntry = ResultOf<typeof STORE_APPS>['storeApps'][number];

/** An app's listing: its name, category, what it asks for and its plans. */
export type AppListingRecord = StoreAppEntry['listing'];

/** One thing an app asks of the store. */
export type AppAccessRecord = AppListingRecord['access'][number];

/**
 * The query key of the store's apps (every apps screen reads it).
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildStoreAppsQueryKey(storeId: string): unknown[] {
  return ['storeApps', storeId];
}

/**
 * Reads the App Store's apps with their installation in the store (24, 25, 108).
 *
 * @param storeId - The store.
 * @returns Every app, in the catalog's order.
 */
export async function requestStoreApps(storeId: string): Promise<StoreAppEntry[]> {
  return (await requestGraphql(STORE_APPS, { storeId })).storeApps;
}

/**
 * Installs an app on one of its plans, approving what it asks for now (25).
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @param planId - The plan.
 * @returns The app's id.
 */
export async function submitAppInstall(
  storeId: string,
  appId: string,
  planId: string,
): Promise<string> {
  return (await requestGraphql(INSTALL_APP, { storeId, appId, planId })).installApp.appId;
}

/**
 * Removes an app from the store (108).
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 */
export async function submitAppUninstall(storeId: string, appId: string): Promise<string> {
  return (await requestGraphql(UNINSTALL_APP, { storeId, appId })).uninstallApp;
}

/**
 * Approves what an installed app asks for now (108).
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 */
export async function submitAppAccessApproval(storeId: string, appId: string): Promise<string> {
  return (await requestGraphql(APPROVE_APP_ACCESS, { storeId, appId })).approveAppAccess.appId;
}
