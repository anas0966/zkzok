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

const PAYMENT_APP_CONNECTION_FIELDS = parseGraphql(`
  fragment PaymentAppConnectionFields on PaymentAppConnection {
    appId mode status problem secretHint publicKey webhookUrl checkedAt currencies connectedAt
    lastEvent { type receivedAt }
  }
`);

const PAYMENT_APP_CONNECTIONS = parseGraphql(
  `
  query PaymentAppConnections($storeId: ID!) {
    paymentAppConnections(storeId: $storeId) { ...PaymentAppConnectionFields }
  }
`,
  [PAYMENT_APP_CONNECTION_FIELDS],
);

const PAYMENT_APP_SETUP = parseGraphql(`
  query PaymentAppSetup($storeId: ID!, $appId: ID!) {
    paymentAppSetup(storeId: $storeId, appId: $appId) { fields { name secret } currencies }
  }
`);

const CONNECT_PAYMENT_APP = parseGraphql(
  `
  mutation ConnectPaymentApp(
    $storeId: ID!, $appId: ID!, $mode: PaymentAppMode!, $credentials: [PaymentCredentialInput!]!
  ) {
    connectPaymentApp(storeId: $storeId, appId: $appId, mode: $mode, credentials: $credentials) {
      ...PaymentAppConnectionFields
    }
  }
`,
  [PAYMENT_APP_CONNECTION_FIELDS],
);

const CHECK_PAYMENT_APP_CONNECTION = parseGraphql(
  `
  mutation CheckPaymentAppConnection($storeId: ID!, $appId: ID!) {
    checkPaymentAppConnection(storeId: $storeId, appId: $appId) { ...PaymentAppConnectionFields }
  }
`,
  [PAYMENT_APP_CONNECTION_FIELDS],
);

const DISCONNECT_PAYMENT_APP = parseGraphql(`
  mutation DisconnectPaymentApp($storeId: ID!, $appId: ID!) {
    disconnectPaymentApp(storeId: $storeId, appId: $appId)
  }
`);

/** A store's connection to a payment app (P5-06): never its keys, only their hint. */
export type PaymentAppConnectionRecord = ResultOf<
  typeof PAYMENT_APP_CONNECTIONS
>['paymentAppConnections'][number];

/** A payment app's mode. */
export type PaymentAppModeValue = PaymentAppConnectionRecord['mode'];

/**
 * The query key of the store's payment app connections (25b and 40 read it).
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildPaymentConnectionsQueryKey(storeId: string): unknown[] {
  return ['paymentAppConnections', storeId];
}

/**
 * Reads the store's payment app connections (P5-06).
 *
 * @param storeId - The store.
 * @returns Each connected app.
 */
export async function requestPaymentConnections(
  storeId: string,
): Promise<PaymentAppConnectionRecord[]> {
  return (await requestGraphql(PAYMENT_APP_CONNECTIONS, { storeId })).paymentAppConnections;
}

/** What a payment app asks for: its key fields and the currencies it charges in. */
export type PaymentAppSetupRecord = NonNullable<
  ResultOf<typeof PAYMENT_APP_SETUP>['paymentAppSetup']
>;

/**
 * Reads what a payment app asks for before it is connected (25b).
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns Its fields and currencies, or `null` when the API has no connector for it.
 */
export async function requestPaymentAppSetup(
  storeId: string,
  appId: string,
): Promise<PaymentAppSetupRecord | null> {
  return (await requestGraphql(PAYMENT_APP_SETUP, { storeId, appId })).paymentAppSetup;
}

/**
 * Connects a payment app with the merchant's keys: the API checks them with the provider first.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @param mode - Test or live.
 * @param credentials - The keys by field name (a secret left empty keeps the saved one).
 * @returns The connection.
 * @throws GraphqlRequestError `CREDENTIALS_INVALID`, `MODE_MISMATCH`, `PROVIDER_UNREACHABLE`,
 *   `VALIDATION` (on the field).
 * @see buildPaymentConnectionsQueryKey - the reads it changes.
 */
export async function submitPaymentAppConnection(
  storeId: string,
  appId: string,
  mode: PaymentAppModeValue,
  credentials: Readonly<Record<string, string>>,
): Promise<PaymentAppConnectionRecord> {
  return (
    await requestGraphql(CONNECT_PAYMENT_APP, {
      storeId,
      appId,
      mode,
      credentials: Object.entries(credentials).map(([name, value]) => ({ name, value })),
    })
  ).connectPaymentApp;
}

/**
 * Checks a connected app's keys with its provider again.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection as it now is.
 */
export async function submitPaymentConnectionCheck(
  storeId: string,
  appId: string,
): Promise<PaymentAppConnectionRecord> {
  return (await requestGraphql(CHECK_PAYMENT_APP_CONNECTION, { storeId, appId }))
    .checkPaymentAppConnection;
}

/**
 * Disconnects a payment app: its keys are deleted.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 */
export async function submitPaymentAppDisconnect(storeId: string, appId: string): Promise<string> {
  return (await requestGraphql(DISCONNECT_PAYMENT_APP, { storeId, appId })).disconnectPaymentApp;
}
