/**
 * A store's payment apps as the checkout and the payouts page use them (P5-06, P5-07): the
 * provider built from the store's connection (kept by the apps module, ADR-0032), the
 * currencies an app charges in, and the member's access to the payments areas.
 * @module payments
 */
import type { DatabaseClient, TenantTransaction } from '@zkzok/db';
import { readStoreAppConnection } from '../apps/index.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import type { PaymentDependencies, ResolvedPaymentApp } from './catalog.ts';
import { PaymentError } from './errors.ts';

/**
 * Requires the member's access to an area of the store: settings for its payment settings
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
 * Builds a store's provider for a payment app from its saved connection: the keys opened for
 * that store and app only.
 *
 * @param deps - The connectors, cipher and API address.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The provider, or `null` without a working connection.
 * @see readStoreAppConnection - the opened connection.
 */
export async function resolveStorePaymentApp(
  deps: PaymentDependencies,
  tx: TenantTransaction,
  storeId: string,
  appId: string,
): Promise<ResolvedPaymentApp | null> {
  const connector = deps.apps(appId);
  if (!connector) return null;
  const connection = await readStoreAppConnection(deps, tx, storeId, appId);
  if (!connection) return null;
  return { provider: connector.createProvider(connection), entry: connector.entry };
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
