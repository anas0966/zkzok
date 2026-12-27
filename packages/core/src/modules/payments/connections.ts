/**
 * Stores' connections to payment apps (P5-06, ADR-0031): the merchant pastes their keys, the
 * app checks them with its provider and registers the store's webhook, and the keys are kept
 * sealed with the field cipher. They never come back: only the secret's last 4 characters and
 * the public key are read. The checkout builds each store's provider from its connection.
 * Connected, checked again and disconnected with settings: edit.
 * @module payments
 */
import type {
  PaymentAppConnector,
  PaymentAppMode,
  PaymentCredentialProblem,
} from '@zkzok/app-sdk/payments';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { findAppListing, listApprovedStoreAppIds } from '../apps/index.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import type {
  PaymentConnectionStatus,
  PaymentDependencies,
  ResolvedPaymentApp,
} from './catalog.ts';
import { PaymentError } from './errors.ts';
import { paymentAppConnections, paymentEvents } from './schema.ts';

/** A store's connection as the admin reads it: never the keys themselves. */
export interface PaymentAppConnectionView {
  readonly appId: string;
  readonly mode: PaymentAppMode;
  readonly status: PaymentConnectionStatus;
  /** Why the last check failed, when it did. */
  readonly problem: PaymentCredentialProblem | null;
  /** The secret key's last 4 characters. */
  readonly secretHint: string;
  readonly publicKey: string | null;
  /** Where the provider sends the store's events. */
  readonly webhookUrl: string;
  /** The last event received from the provider for this store, if any. */
  readonly lastEvent: { readonly type: string; readonly receivedAt: Date } | null;
  readonly checkedAt: Date;
  /** The currencies the app charges in, and whether the store's is one. */
  readonly currencies: readonly string[];
  readonly connectedAt: Date;
}

/** What the merchant sends to connect an app. */
export interface PaymentAppConnectInput {
  readonly mode: PaymentAppMode;
  /** Their keys, by the app's field names; a secret left empty keeps the saved one. */
  readonly credentials: Readonly<Record<string, string>>;
}

/** A credential: a single line, at most 500 characters. */
const CREDENTIAL = z.string().trim().max(500).regex(/^\S*$/u);

/** The problems a provider reports, as the merchant's refusals. */
const PROBLEM_ERRORS = {
  invalid: 'CREDENTIALS_INVALID',
  modeMismatch: 'MODE_MISMATCH',
  unreachable: 'PROVIDER_UNREACHABLE',
} as const;

/**
 * Requires the member's access to an area of the store: settings for its payment apps
 * (P5-02), payouts for its payouts page (P5-07).
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param area - `settings` or `payouts`.
 * @param required - `view` or `edit`.
 * @returns The member's context in the store.
 * @throws PaymentError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function requirePaymentAreaAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  area: 'settings' | 'payouts',
  required: RequiredAccess,
): Promise<StoreAreaScope['context']> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, area, required);
  if (typeof scope === 'string') {
    throw new PaymentError(scope === 'FORBIDDEN' ? 'FORBIDDEN' : 'NOT_FOUND');
  }
  return scope.context;
}

/**
 * The cipher's context for a store's app: the keys open only for the same store and app.
 *
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The context.
 */
function buildConnectionContext(storeId: string, appId: string): string {
  return `${storeId}:payment-app:${appId}`;
}

/**
 * The store's webhook address for an app at the platform.
 *
 * @param deps - Where the API is.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The address.
 */
function buildWebhookUrl(
  deps: Pick<PaymentDependencies, 'webhookBaseUrl'>,
  storeId: string,
  appId: string,
): string {
  return `${deps.webhookBaseUrl.replace(/\/$/u, '')}/payments/v1/webhooks/${appId}/${storeId}`;
}

/**
 * Finds an installed, approved payment app's connector.
 *
 * @param deps - The connectors.
 * @param tx - The store's transaction.
 * @param appId - The app.
 * @returns Its connector.
 * @throws PaymentError `NOT_FOUND` (not a payment app, or not installed), `UNAVAILABLE` (no
 *   connector for it in this environment).
 */
async function requireInstalledConnector(
  deps: PaymentDependencies,
  tx: TenantTransaction,
  appId: string,
): Promise<PaymentAppConnector> {
  if (findAppListing(appId)?.category !== 'payments') throw new PaymentError('NOT_FOUND');
  if (!(await listApprovedStoreAppIds(tx, 'payments')).includes(appId)) {
    throw new PaymentError('NOT_FOUND');
  }
  const connector = deps.apps(appId);
  if (!connector) throw new PaymentError('UNAVAILABLE');
  return connector;
}

/**
 * Builds a store's provider for an app from its saved connection: the keys opened for that
 * store and app only.
 *
 * @param deps - The connectors, cipher and API address.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The provider, or `null` without a working connection.
 * @see connectPaymentApp - the connection.
 */
export async function resolveStorePaymentApp(
  deps: PaymentDependencies,
  tx: TenantTransaction,
  storeId: string,
  appId: string,
): Promise<ResolvedPaymentApp | null> {
  const connector = deps.apps(appId);
  if (!connector) return null;
  const [row] = await tx
    .select()
    .from(paymentAppConnections)
    .where(eq(paymentAppConnections.appId, appId));
  if (row?.status !== 'connected') return null;
  const context = buildConnectionContext(storeId, appId);
  const credentials = z
    .record(z.string(), z.string())
    .parse(JSON.parse(await deps.cipher.decrypt(row.credentials, context)));
  const secret = row.webhookSecret ? await deps.cipher.decrypt(row.webhookSecret, context) : null;
  return {
    provider: connector.createProvider({
      mode: row.mode,
      credentials,
      webhook: { id: row.webhookId, secret },
      webhookUrl: buildWebhookUrl(deps, storeId, appId),
    }),
    entry: connector.entry,
  };
}

/**
 * Tells whether a connected app charges in a currency.
 *
 * @param deps - The connectors.
 * @param appId - The app.
 * @param currency - The ISO currency.
 * @returns True when the app takes it.
 */
export function isPaymentAppCurrency(
  deps: Pick<PaymentDependencies, 'apps'>,
  appId: string,
  currency: string,
): boolean {
  return deps.apps(appId)?.currencies.includes(currency.toUpperCase()) ?? false;
}

/**
 * Describes a connection for the admin, with its last event.
 *
 * @param deps - The connectors and API address.
 * @param tx - The store's transaction.
 * @param row - The connection.
 * @returns What the admin reads.
 */
async function describeConnection(
  deps: PaymentDependencies,
  tx: TenantTransaction,
  row: typeof paymentAppConnections.$inferSelect,
): Promise<PaymentAppConnectionView> {
  const [last] = await tx
    .select({ type: paymentEvents.type, receivedAt: paymentEvents.receivedAt })
    .from(paymentEvents)
    .where(eq(paymentEvents.appId, row.appId))
    .orderBy(desc(paymentEvents.receivedAt))
    .limit(1);
  const connector = deps.apps(row.appId);
  return {
    appId: row.appId,
    mode: row.mode,
    status: row.status,
    problem: (row.problem as PaymentCredentialProblem | null) ?? null,
    secretHint: row.secretHint,
    publicKey: row.publicKey,
    webhookUrl: buildWebhookUrl(deps, row.storeId, row.appId),
    lastEvent: last ? { type: last.type, receivedAt: last.receivedAt } : null,
    checkedAt: row.checkedAt,
    currencies: connector?.currencies ?? [],
    connectedAt: row.createdAt,
  };
}

/**
 * Reads a store's connection to a payment app, without its keys.
 *
 * @param deps - The database, connectors and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection, or `null` when the app is not connected.
 * @throws PaymentError `NOT_FOUND`, `FORBIDDEN` (settings: view).
 */
export async function readPaymentAppConnection(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
  appId: string,
): Promise<PaymentAppConnectionView | null> {
  const context = await requirePaymentAreaAccess(
    deps.database,
    userId,
    storeId,
    'settings',
    'view',
  );
  return runInTenantContext(deps.database, context, async (tx) => {
    const [row] = await tx
      .select()
      .from(paymentAppConnections)
      .where(eq(paymentAppConnections.appId, appId));
    return row ? describeConnection(deps, tx, row) : null;
  });
}

/**
 * Lists a store's payment app connections, for settings · payments (40).
 *
 * @param deps - The database, connectors and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @returns Each connection, without keys.
 * @throws PaymentError `NOT_FOUND`, `FORBIDDEN` (settings: view).
 */
export async function listPaymentAppConnections(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
): Promise<PaymentAppConnectionView[]> {
  const context = await requirePaymentAreaAccess(
    deps.database,
    userId,
    storeId,
    'settings',
    'view',
  );
  return runInTenantContext(deps.database, context, async (tx) => {
    const rows = await tx.select().from(paymentAppConnections);
    return Promise.all(rows.map((row) => describeConnection(deps, tx, row)));
  });
}

/**
 * Connects a payment app with the merchant's keys: checks them with the provider (and their
 * mode), registers the store's webhook, then saves them sealed. Connecting again replaces the
 * keys and the webhook; a secret left empty keeps the saved one. Nothing is saved when the
 * provider refuses them.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app (installed and approved).
 * @param input - The mode and keys.
 * @returns The connection, without keys.
 * @throws PaymentError `NOT_FOUND`, `FORBIDDEN` (settings: edit), `UNAVAILABLE`, `VALIDATION`
 *   (a missing key, on its field), `CREDENTIALS_INVALID`, `MODE_MISMATCH`,
 *   `PROVIDER_UNREACHABLE`.
 * @see resolveStorePaymentApp - the provider built from it.
 */
export async function connectPaymentApp(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
  appId: string,
  input: PaymentAppConnectInput,
): Promise<PaymentAppConnectionView> {
  const context = await requirePaymentAreaAccess(
    deps.database,
    userId,
    storeId,
    'settings',
    'edit',
  );
  const { connector, saved } = await runInTenantContext(deps.database, context, async (tx) => {
    const found = await requireInstalledConnector(deps, tx, appId);
    const [row] = await tx
      .select()
      .from(paymentAppConnections)
      .where(eq(paymentAppConnections.appId, appId));
    return { connector: found, saved: row ?? null };
  });
  const sealContext = buildConnectionContext(storeId, appId);
  const previous = saved
    ? z
        .record(z.string(), z.string())
        .parse(JSON.parse(await deps.cipher.decrypt(saved.credentials, sealContext)))
    : {};
  const credentials: Record<string, string> = {};
  for (const field of connector.credentialFields) {
    const typed = CREDENTIAL.safeParse(input.credentials[field.name] ?? '');
    if (!typed.success) throw new PaymentError('VALIDATION', field.name);
    // A secret left empty keeps the saved one, in the same mode only.
    const value =
      typed.data === '' && field.secret && saved?.mode === input.mode
        ? (previous[field.name] ?? '')
        : typed.data;
    if (value === '') throw new PaymentError('VALIDATION', field.name);
    credentials[field.name] = value;
  }
  const problem = await connector.checkCredentials(credentials, input.mode);
  if (problem) throw new PaymentError(PROBLEM_ERRORS[problem]);
  const webhookUrl = buildWebhookUrl(deps, storeId, appId);
  if (saved?.webhookId) {
    // The old endpoint goes; a failure here leaves it pointing at the same address.
    await connector.removeWebhook(previous, saved.mode, saved.webhookId).catch(() => undefined);
  }
  const webhook = await connector.registerWebhook(credentials, input.mode, webhookUrl).catch(() => {
    throw new PaymentError('PROVIDER_UNREACHABLE');
  });
  const secretField = connector.credentialFields.find((field) => field.secret);
  const publicField = connector.credentialFields.find((field) => !field.secret);
  const values = {
    mode: input.mode,
    credentials: await deps.cipher.encrypt(JSON.stringify(credentials), sealContext),
    secretHint: (secretField ? (credentials[secretField.name] ?? '') : '').slice(-4),
    publicKey: publicField ? (credentials[publicField.name] ?? null) : null,
    webhookId: webhook.id,
    webhookSecret: webhook.secret ? await deps.cipher.encrypt(webhook.secret, sealContext) : null,
    status: 'connected' as const,
    problem: null,
    checkedAt: new Date(),
    connectedBy: userId,
    updatedAt: new Date(),
  };
  return runInTenantContext(deps.database, context, async (tx) => {
    const [row] = await tx
      .insert(paymentAppConnections)
      .values({ storeId, appId, ...values })
      .onConflictDoUpdate({
        target: [paymentAppConnections.storeId, paymentAppConnections.appId],
        set: values,
      })
      .returning();
    if (!row) throw new Error('The connection was not saved.');
    return describeConnection(deps, tx, row);
  });
}

/**
 * Checks a saved connection's keys with the provider again ("Check connection"): a refused key
 * marks the connection as an error, and the card option goes until it is fixed.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The connection as it now is.
 * @throws PaymentError `NOT_FOUND` (not connected), `FORBIDDEN` (settings: edit),
 *   `UNAVAILABLE`, `PROVIDER_UNREACHABLE` (nothing changes).
 */
export async function checkPaymentAppConnection(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
  appId: string,
): Promise<PaymentAppConnectionView> {
  const context = await requirePaymentAreaAccess(
    deps.database,
    userId,
    storeId,
    'settings',
    'edit',
  );
  const [row] = await runInTenantContext(deps.database, context, (tx) =>
    tx.select().from(paymentAppConnections).where(eq(paymentAppConnections.appId, appId)),
  );
  if (!row) throw new PaymentError('NOT_FOUND');
  const connector = deps.apps(appId);
  if (!connector) throw new PaymentError('UNAVAILABLE');
  const credentials = z
    .record(z.string(), z.string())
    .parse(
      JSON.parse(
        await deps.cipher.decrypt(row.credentials, buildConnectionContext(storeId, appId)),
      ),
    );
  const problem = await connector.checkCredentials(credentials, row.mode);
  if (problem === 'unreachable') throw new PaymentError('PROVIDER_UNREACHABLE');
  return runInTenantContext(deps.database, context, async (tx) => {
    const [updated] = await tx
      .update(paymentAppConnections)
      .set({
        status: problem ? 'error' : 'connected',
        problem,
        checkedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(paymentAppConnections.id, row.id)))
      .returning();
    if (!updated) throw new PaymentError('NOT_FOUND');
    return describeConnection(deps, tx, updated);
  });
}

/**
 * Disconnects a payment app: its webhook endpoint is removed at the provider (when it can be)
 * and the keys are deleted here. The card option goes with them; attempts stay on their
 * orders.
 *
 * @param deps - The database, connectors and cipher.
 * @param userId - The member.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The app's id.
 * @throws PaymentError `NOT_FOUND` (not connected), `FORBIDDEN` (settings: edit).
 */
export async function disconnectPaymentApp(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
  appId: string,
): Promise<string> {
  const context = await requirePaymentAreaAccess(
    deps.database,
    userId,
    storeId,
    'settings',
    'edit',
  );
  const [row] = await runInTenantContext(deps.database, context, (tx) =>
    tx.delete(paymentAppConnections).where(eq(paymentAppConnections.appId, appId)).returning(),
  );
  if (!row) throw new PaymentError('NOT_FOUND');
  const connector = deps.apps(appId);
  if (connector && row.webhookId) {
    const credentials = z
      .record(z.string(), z.string())
      .parse(
        JSON.parse(
          await deps.cipher.decrypt(row.credentials, buildConnectionContext(storeId, appId)),
        ),
      );
    // Best effort: the keys are gone either way, and the provider stops reaching a store
    // that answers 404.
    await connector.removeWebhook(credentials, row.mode, row.webhookId).catch(() => undefined);
  }
  return appId;
}
