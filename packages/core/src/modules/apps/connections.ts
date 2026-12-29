/**
 * Stores' connections to apps (P5-06, ADR-0031, ADR-0032): payment and shipping apps alike.
 * The merchant pastes their keys, the app checks them with its provider and registers the
 * store's webhook, and the keys are kept sealed with the field cipher. They never come back:
 * only the secret's last 4 characters and the public key are read. Each kind of app builds its
 * provider (a payment provider, a carrier) from the opened connection. Read with settings:
 * view; connected, checked again and disconnected with settings: edit.
 * @module apps
 */
import type {
  AppConnection,
  AppConnector,
  AppCredentialProblem,
  AppMode,
} from '@zkzok/app-sdk/connections';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FieldCipher } from '../../field-cipher.ts';
import { findAppListing, type AppCategory, type AppConnectionStatus } from './catalog.ts';
import { AppError } from './errors.ts';
import { listApprovedStoreAppIds, requireAppsAccess } from './installs.ts';
import { appConnections } from './schema.ts';

/** Each connectable app's connector: the real adapters, or the simulators'. */
export type AppConnectorRegistry = (appId: string) => AppConnector | null;

/** What the connection services need. */
export interface AppConnectionDependencies {
  readonly database: DatabaseClient;
  readonly connectors: AppConnectorRegistry;
  /** Seals the merchants' keys. */
  readonly cipher: FieldCipher;
  /** The API's public address, where providers send each store's webhooks. */
  readonly webhookBaseUrl: string;
}

/** A store's connection as the admin reads it: never the keys themselves. */
export interface AppConnectionView {
  readonly appId: string;
  readonly category: AppCategory;
  readonly mode: AppMode;
  readonly status: AppConnectionStatus;
  /** Why the last check failed, when it did. */
  readonly problem: AppCredentialProblem | null;
  /** The secret key's last 4 characters. */
  readonly secretHint: string;
  readonly publicKey: string | null;
  /** Where the provider sends the store's events. */
  readonly webhookUrl: string;
  /** The last event received from the provider for this store, if any. */
  readonly lastEvent: { readonly type: string; readonly receivedAt: Date } | null;
  readonly checkedAt: Date;
  /** The currencies the app works in. */
  readonly currencies: readonly string[];
  readonly connectedAt: Date;
}

/** What the merchant sends to connect an app. */
export interface AppConnectInput {
  readonly mode: AppMode;
  /** Their keys, by the app's field names; a secret left empty keeps the saved one. */
  readonly credentials: Readonly<Record<string, string>>;
}

/** A connection as the store keeps it, for the services that read their apps. */
export type AppConnectionRecord = typeof appConnections.$inferSelect;

/** A credential: a single line, at most 500 characters. */
// Up to 2,000 characters: Meta's Embedded Signup code runs to several hundred (P5-10).
const CREDENTIAL = z.string().trim().max(2000).regex(/^\S*$/u);

/** Sealed credentials, once opened. */
const OPENED_CREDENTIALS = z.record(z.string(), z.string());

/** The problems a provider reports, as the merchant's refusals. */
const PROBLEM_ERRORS = {
  invalid: 'CREDENTIALS_INVALID',
  modeMismatch: 'MODE_MISMATCH',
  unreachable: 'PROVIDER_UNREACHABLE',
} as const;

/** The cipher's name for each kind of app (payment apps' rows were sealed before ADR-0032). */
const SEAL_KINDS: Readonly<Record<AppCategory, string>> = {
  payments: 'payment-app',
  shipping: 'shipping-app',
  messaging: 'messaging-app',
};

/**
 * The category of an app in the catalog.
 *
 * @param appId - The app.
 * @returns Its category.
 * @throws AppError `NOT_FOUND` (not in the catalog).
 */
function requireAppCategory(appId: string): AppCategory {
  const listing = findAppListing(appId);
  if (!listing) throw new AppError('NOT_FOUND');
  return listing.category;
}

/**
 * The cipher's context for a store's app: the keys open only for the same store and app.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The context.
 */
function buildConnectionContext(storeId: string, appId: string): string {
  return `${storeId}:${SEAL_KINDS[requireAppCategory(appId)]}:${appId}`;
}

/**
 * The store's webhook address for an app at the platform: under its kind's routes
 * (`/payments/v1/webhooks/…`, `/shipping/v1/webhooks/…`).
 *
 * @param webhookBaseUrl - The API's public address.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The address.
 */
export function buildAppWebhookUrl(webhookBaseUrl: string, storeId: string, appId: string): string {
  const category = requireAppCategory(appId);
  return `${webhookBaseUrl.replace(/\/$/u, '')}/${category}/v1/webhooks/${appId}/${storeId}`;
}

/**
 * Opens a connection's sealed keys.
 *
 * @param cipher - The field cipher.
 * @param row - The connection.
 * @returns The keys, by field name.
 */
async function openCredentials(
  cipher: FieldCipher,
  row: Pick<AppConnectionRecord, 'storeId' | 'appId' | 'credentials'>,
): Promise<Record<string, string>> {
  const context = buildConnectionContext(row.storeId, row.appId);
  return OPENED_CREDENTIALS.parse(JSON.parse(await cipher.decrypt(row.credentials, context)));
}

/**
 * Finds an installed, approved app's connector.
 *
 * @param deps - The connectors.
 * @param tx - The store's transaction.
 * @param appId - The app.
 * @returns Its connector.
 * @throws AppError `NOT_FOUND` (not in the catalog, or not installed), `UNAVAILABLE` (no
 *   connector for it in this environment).
 */
async function requireInstalledConnector(
  deps: Pick<AppConnectionDependencies, 'connectors'>,
  tx: TenantTransaction,
  appId: string,
): Promise<AppConnector> {
  const category = requireAppCategory(appId);
  if (!(await listApprovedStoreAppIds(tx, category)).includes(appId)) {
    throw new AppError('NOT_FOUND');
  }
  const connector = deps.connectors(appId);
  if (!connector) throw new AppError('UNAVAILABLE');
  return connector;
}

/**
 * Lists a store's connections to apps of one kind, in the order they were connected.
 *
 * @param tx - The store's transaction.
 * @param category - Payments or shipping.
 * @returns The connections, sealed.
 * @see readStoreAppConnection - opening one.
 */
export async function listStoreAppConnectionRecords(
  tx: TenantTransaction,
  category: AppCategory,
): Promise<AppConnectionRecord[]> {
  const rows = await tx.select().from(appConnections).orderBy(appConnections.createdAt);
  return rows.filter((row) => findAppListing(row.appId)?.category === category);
}

/**
 * Opens a store's working connection to an app, for its kind to build the provider: the keys
 * opened for that store and app only.
 *
 * @param deps - The cipher and API address.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection, or `null` when the app is not connected or its keys were refused.
 * @see connectApp - the connection.
 */
export async function readStoreAppConnection(
  deps: Pick<AppConnectionDependencies, 'cipher' | 'webhookBaseUrl'>,
  tx: TenantTransaction,
  storeId: string,
  appId: string,
): Promise<AppConnection | null> {
  if (!findAppListing(appId)) return null;
  const [row] = await tx.select().from(appConnections).where(eq(appConnections.appId, appId));
  if (row?.status !== 'connected') return null;
  const secret = row.webhookSecret
    ? await deps.cipher.decrypt(row.webhookSecret, buildConnectionContext(storeId, appId))
    : null;
  return {
    mode: row.mode,
    credentials: await openCredentials(deps.cipher, row),
    webhook: { id: row.webhookId, secret },
    webhookUrl: buildAppWebhookUrl(deps.webhookBaseUrl, storeId, appId),
  };
}

/**
 * Keeps the last event an app sent a store, for its connection's page (25b). Called by the
 * app kind's webhook handler once the event is handled.
 *
 * @param tx - The store's transaction.
 * @param appId - The app.
 * @param type - The provider's event type.
 * @returns Resolves once kept.
 */
export async function recordAppConnectionEvent(
  tx: TenantTransaction,
  appId: string,
  type: string,
): Promise<void> {
  await tx
    .update(appConnections)
    .set({ lastEventType: type, lastEventAt: new Date() })
    .where(eq(appConnections.appId, appId));
}

/**
 * Describes a connection for the admin.
 *
 * @param deps - The connectors and API address.
 * @param row - The connection.
 * @returns What the admin reads.
 */
function describeAppConnection(
  deps: Pick<AppConnectionDependencies, 'connectors' | 'webhookBaseUrl'>,
  row: AppConnectionRecord,
): AppConnectionView {
  return {
    appId: row.appId,
    category: requireAppCategory(row.appId),
    mode: row.mode,
    status: row.status,
    problem: (row.problem as AppCredentialProblem | null) ?? null,
    secretHint: row.secretHint,
    publicKey: row.publicKey,
    webhookUrl: buildAppWebhookUrl(deps.webhookBaseUrl, row.storeId, row.appId),
    lastEvent:
      row.lastEventType && row.lastEventAt
        ? { type: row.lastEventType, receivedAt: row.lastEventAt }
        : null,
    checkedAt: row.checkedAt,
    currencies: deps.connectors(row.appId)?.currencies ?? [],
    connectedAt: row.createdAt,
  };
}

/**
 * Reads a store's connection to an app, without its keys.
 *
 * @param deps - The database, connectors and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection, or `null` when the app is not connected.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN` (settings: view).
 */
export async function readAppConnection(
  deps: Omit<AppConnectionDependencies, 'cipher'>,
  userId: string,
  storeId: string,
  appId: string,
): Promise<AppConnectionView | null> {
  const scope = await requireAppsAccess(deps.database, userId, storeId, 'view');
  const [row] = await runInTenantContext(deps.database, scope.context, (tx) =>
    tx.select().from(appConnections).where(eq(appConnections.appId, appId)),
  );
  return row ? describeAppConnection(deps, row) : null;
}

/**
 * Lists a store's app connections of one kind, for settings · payments (40) and shipping (42).
 *
 * @param deps - The database, connectors and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param category - Payments or shipping.
 * @returns Each connection, without keys.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN` (settings: view).
 */
export async function listAppConnections(
  deps: Omit<AppConnectionDependencies, 'cipher'>,
  userId: string,
  storeId: string,
  category: AppCategory,
): Promise<AppConnectionView[]> {
  const scope = await requireAppsAccess(deps.database, userId, storeId, 'view');
  const rows = await runInTenantContext(deps.database, scope.context, (tx) =>
    listStoreAppConnectionRecords(tx, category),
  );
  return rows.map((row) => describeAppConnection(deps, row));
}

/**
 * Reads the keys a merchant sends, by the app's fields: a secret left empty keeps the saved
 * one in the same mode.
 *
 * @param connector - The app's connector.
 * @param input - The mode and keys sent.
 * @param saved - The saved connection's mode and opened keys, if any.
 * @returns The keys to check.
 * @throws AppError `VALIDATION` naming the field.
 */
function readSubmittedCredentials(
  connector: AppConnector,
  input: AppConnectInput,
  saved: { readonly mode: AppMode; readonly credentials: Record<string, string> } | null,
): Record<string, string> {
  const credentials: Record<string, string> = {};
  for (const field of connector.credentialFields) {
    const typed = CREDENTIAL.safeParse(input.credentials[field.name] ?? '');
    if (!typed.success) throw new AppError('VALIDATION', field.name);
    const value =
      typed.data === '' && field.secret && saved?.mode === input.mode
        ? (saved.credentials[field.name] ?? '')
        : typed.data;
    if (value === '') throw new AppError('VALIDATION', field.name);
    credentials[field.name] = value;
  }
  return credentials;
}

/**
 * Connects an app with the merchant's keys: checks them with the provider (and their mode),
 * registers the store's webhook, then saves them sealed. Connecting again replaces the keys and
 * the webhook; a secret left empty keeps the saved one. Nothing is saved when the provider
 * refuses them.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app (installed and approved).
 * @param input - The mode and keys.
 * @returns The connection, without keys.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN` (settings: edit), `UNAVAILABLE`, `VALIDATION` (a
 *   missing key, on its field), `CREDENTIALS_INVALID`, `MODE_MISMATCH`, `PROVIDER_UNREACHABLE`.
 * @see readStoreAppConnection - the connection opened for the app's provider.
 */
export async function connectApp(
  deps: AppConnectionDependencies,
  userId: string,
  storeId: string,
  appId: string,
  input: AppConnectInput,
): Promise<AppConnectionView> {
  const scope = await requireAppsAccess(deps.database, userId, storeId, 'edit');
  const { connector, saved } = await runInTenantContext(
    deps.database,
    scope.context,
    async (tx) => {
      const found = await requireInstalledConnector(deps, tx, appId);
      const [row] = await tx.select().from(appConnections).where(eq(appConnections.appId, appId));
      return { connector: found, saved: row ?? null };
    },
  );
  const previous = saved ? await openCredentials(deps.cipher, saved) : {};
  const credentials = readSubmittedCredentials(
    connector,
    input,
    saved ? { mode: saved.mode, credentials: previous } : null,
  );
  // An app connected without pasted keys exchanges the submission first (P5-10).
  const exchanged = connector.exchangeCredentials
    ? await connector.exchangeCredentials(credentials, input.mode)
    : null;
  if (typeof exchanged === 'string') throw new AppError(PROBLEM_ERRORS[exchanged]);
  const kept = exchanged?.credentials ?? credentials;
  const problem = await connector.checkCredentials(kept, input.mode);
  if (problem) throw new AppError(PROBLEM_ERRORS[problem]);
  const webhookUrl = buildAppWebhookUrl(deps.webhookBaseUrl, storeId, appId);
  if (saved?.webhookId) {
    // The old endpoint goes; a failure here leaves it pointing at the same address.
    await connector.removeWebhook(previous, saved.mode, saved.webhookId).catch(() => undefined);
  }
  const webhook = await connector.registerWebhook(kept, input.mode, webhookUrl).catch(() => {
    throw new AppError('PROVIDER_UNREACHABLE');
  });
  const sealContext = buildConnectionContext(storeId, appId);
  const secretField = connector.credentialFields.find((field) => field.secret);
  const publicField = connector.credentialFields.find((field) => !field.secret);
  const values = {
    mode: input.mode,
    credentials: await deps.cipher.encrypt(JSON.stringify(kept), sealContext),
    secretHint:
      exchanged?.secretHint ?? (secretField ? (credentials[secretField.name] ?? '') : '').slice(-4),
    publicKey:
      exchanged === null
        ? publicField
          ? (credentials[publicField.name] ?? null)
          : null
        : exchanged.publicKey,
    webhookId: webhook.id,
    webhookSecret: webhook.secret ? await deps.cipher.encrypt(webhook.secret, sealContext) : null,
    status: 'connected' as const,
    problem: null,
    checkedAt: new Date(),
    connectedBy: userId,
    updatedAt: new Date(),
  };
  const [row] = await runInTenantContext(deps.database, scope.context, (tx) =>
    tx
      .insert(appConnections)
      .values({ storeId, appId, ...values })
      .onConflictDoUpdate({
        target: [appConnections.storeId, appConnections.appId],
        set: values,
      })
      .returning(),
  );
  if (!row) throw new Error('The connection was not saved.');
  return describeAppConnection(deps, row);
}

/**
 * Checks a saved connection's keys with the provider again ("Check connection"): a refused key
 * marks the connection as an error, and the app stops being offered until it is fixed.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection as it now is.
 * @throws AppError `NOT_FOUND` (not connected), `FORBIDDEN` (settings: edit), `UNAVAILABLE`,
 *   `PROVIDER_UNREACHABLE` (nothing changes).
 */
export async function checkAppConnection(
  deps: AppConnectionDependencies,
  userId: string,
  storeId: string,
  appId: string,
): Promise<AppConnectionView> {
  const scope = await requireAppsAccess(deps.database, userId, storeId, 'edit');
  const [row] = await runInTenantContext(deps.database, scope.context, (tx) =>
    tx.select().from(appConnections).where(eq(appConnections.appId, appId)),
  );
  if (!row) throw new AppError('NOT_FOUND');
  const connector = deps.connectors(appId);
  if (!connector) throw new AppError('UNAVAILABLE');
  const problem = await connector.checkCredentials(
    await openCredentials(deps.cipher, row),
    row.mode,
  );
  if (problem === 'unreachable') throw new AppError('PROVIDER_UNREACHABLE');
  const [updated] = await runInTenantContext(deps.database, scope.context, (tx) =>
    tx
      .update(appConnections)
      .set({
        status: problem ? 'error' : 'connected',
        problem,
        checkedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(appConnections.id, row.id))
      .returning(),
  );
  if (!updated) throw new AppError('NOT_FOUND');
  return describeAppConnection(deps, updated);
}

/**
 * Disconnects an app: its webhook endpoint is removed at the provider (when it can be) and the
 * keys are deleted here. What the app did for the store stays on its orders.
 *
 * @param deps - The database, connectors and cipher.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 * @throws AppError `NOT_FOUND` (not connected), `FORBIDDEN` (settings: edit).
 */
export async function disconnectApp(
  deps: Omit<AppConnectionDependencies, 'webhookBaseUrl'>,
  userId: string,
  storeId: string,
  appId: string,
): Promise<string> {
  const scope = await requireAppsAccess(deps.database, userId, storeId, 'edit');
  const [row] = await runInTenantContext(deps.database, scope.context, (tx) =>
    tx.delete(appConnections).where(eq(appConnections.appId, appId)).returning(),
  );
  if (!row) throw new AppError('NOT_FOUND');
  const connector = deps.connectors(appId);
  if (connector && row.webhookId) {
    // Best effort: the keys are gone either way, and the provider stops reaching a store
    // that answers 404.
    const credentials = await openCredentials(deps.cipher, row);
    await connector.removeWebhook(credentials, row.mode, row.webhookId).catch(() => undefined);
  }
  return appId;
}
