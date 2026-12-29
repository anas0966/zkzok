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

/** A connection's fields: every screen that reads or changes a connection selects them. */
export const APP_CONNECTION_FIELDS = parseGraphql(`
  fragment AppConnectionFields on AppConnection {
    appId category mode status problem secretHint publicKey webhookUrl checkedAt currencies
    connectedAt lastEvent { type receivedAt }
  }
`);

const APP_CONNECTIONS = parseGraphql(
  `
  query AppConnections($storeId: ID!, $category: AppConnectionCategory!) {
    appConnections(storeId: $storeId, category: $category) { ...AppConnectionFields }
  }
`,
  [APP_CONNECTION_FIELDS],
);

const APP_SETUP = parseGraphql(`
  query AppSetup($storeId: ID!, $appId: ID!) {
    appSetup(storeId: $storeId, appId: $appId) { fields { name secret } currencies }
  }
`);

const CONNECT_APP = parseGraphql(
  `
  mutation ConnectApp(
    $storeId: ID!, $appId: ID!, $mode: AppMode!, $credentials: [AppCredentialInput!]!
  ) {
    connectApp(storeId: $storeId, appId: $appId, mode: $mode, credentials: $credentials) {
      ...AppConnectionFields
    }
  }
`,
  [APP_CONNECTION_FIELDS],
);

const CHECK_APP_CONNECTION = parseGraphql(
  `
  mutation CheckAppConnection($storeId: ID!, $appId: ID!) {
    checkAppConnection(storeId: $storeId, appId: $appId) { ...AppConnectionFields }
  }
`,
  [APP_CONNECTION_FIELDS],
);

const DISCONNECT_APP = parseGraphql(`
  mutation DisconnectApp($storeId: ID!, $appId: ID!) {
    disconnectApp(storeId: $storeId, appId: $appId)
  }
`);

/** A store's connection to an app (P5-06, ADR-0032): never its keys, only their hint. */
export type AppConnectionRecord = ResultOf<typeof APP_CONNECTIONS>['appConnections'][number];

/** An app's mode. */
export type AppModeValue = AppConnectionRecord['mode'];

/** The kinds of app connected with keys: payments (40) and shipping (42). */
export type AppConnectionCategoryValue = AppConnectionRecord['category'];

/**
 * The query key of the store's app connections of a kind (25b, 40 and 42 read it).
 *
 * @param storeId - The store.
 * @param category - Payments or shipping.
 * @returns The key.
 */
export function buildAppConnectionsQueryKey(
  storeId: string,
  category: AppConnectionCategoryValue,
): unknown[] {
  return ['appConnections', storeId, category];
}

/**
 * Reads the store's app connections of a kind.
 *
 * @param storeId - The store.
 * @param category - Payments or shipping.
 * @returns Each connected app.
 */
export async function requestAppConnections(
  storeId: string,
  category: AppConnectionCategoryValue,
): Promise<AppConnectionRecord[]> {
  return (await requestGraphql(APP_CONNECTIONS, { storeId, category })).appConnections;
}

/** What an app asks for: its key fields and the currencies it works in. */
export type AppSetupRecord = NonNullable<ResultOf<typeof APP_SETUP>['appSetup']>;

/**
 * Reads what an app asks for before it is connected (25b).
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns Its fields and currencies, or `null` when the API has no connector for it.
 */
export async function requestAppSetup(
  storeId: string,
  appId: string,
): Promise<AppSetupRecord | null> {
  return (await requestGraphql(APP_SETUP, { storeId, appId })).appSetup;
}

/**
 * Connects an app with the merchant's keys: the API checks them with the provider first.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @param mode - Test or live.
 * @param credentials - The keys by field name (a secret left empty keeps the saved one).
 * @returns The connection.
 * @throws GraphqlRequestError `CREDENTIALS_INVALID`, `MODE_MISMATCH`, `PROVIDER_UNREACHABLE`,
 *   `VALIDATION` (on the field).
 * @see buildAppConnectionsQueryKey - the reads it changes.
 */
export async function submitAppConnection(
  storeId: string,
  appId: string,
  mode: AppModeValue,
  credentials: Readonly<Record<string, string>>,
): Promise<AppConnectionRecord> {
  return (
    await requestGraphql(CONNECT_APP, {
      storeId,
      appId,
      mode,
      credentials: Object.entries(credentials).map(([name, value]) => ({ name, value })),
    })
  ).connectApp;
}

/**
 * Checks a connected app's keys with its provider again.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection as it now is.
 */
export async function submitAppConnectionCheck(
  storeId: string,
  appId: string,
): Promise<AppConnectionRecord> {
  return (await requestGraphql(CHECK_APP_CONNECTION, { storeId, appId })).checkAppConnection;
}

/**
 * Disconnects an app: its keys are deleted.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 */
export async function submitAppDisconnect(storeId: string, appId: string): Promise<string> {
  return (await requestGraphql(DISCONNECT_APP, { storeId, appId })).disconnectApp;
}
