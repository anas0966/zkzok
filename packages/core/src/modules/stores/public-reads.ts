/**
 * The store's settings as the online store reads them (P3-03), in the public context
 * (`runInPublicStoreContext`): row-level security shows the store only once it is set up and
 * not archived.
 * @module stores
 */
import type { TenantTransaction } from '@zkzok/db';
import {
  MARKET_COUNTRIES,
  type MarketCountry,
  type StoreCurrency,
  type StorefrontLanguage,
} from './catalog.ts';
import { eq, sql } from 'drizzle-orm';
import { stores } from './schema.ts';

/**
 * The public transaction's store by its id (`app.public_store_id`), the condition its reads
 * add (P4-13): row-level security still decides what shows, but the read goes through the
 * primary key instead of leaving every store to the policies, one of which calls a function
 * per row (a 13,000-store table took ~180ms a read).
 */
const IS_PUBLIC_STORE = eq(
  stores.id,
  sql`nullif(current_setting('app.public_store_id', true), '')::uuid`,
);

/** A market the store sells in, with its currency. */
export interface PublicStoreMarket {
  readonly country: MarketCountry;
  readonly currency: StoreCurrency;
}

/** What shoppers may know of a store. */
export interface PublicStore {
  readonly id: string;
  readonly name: string;
  readonly languages: readonly StorefrontLanguage[];
  readonly defaultLanguage: StorefrontLanguage;
  readonly defaultCurrency: StoreCurrency;
  /** Its markets, the primary one first. */
  readonly markets: readonly PublicStoreMarket[];
  /**
   * Closed for its subscription (P5-12): the storefront shows "back soon" instead of its
   * pages, and checkout takes no order.
   */
  readonly closed: boolean;
}

/**
 * Reads the public store's settings.
 *
 * @param tx - A public store transaction.
 * @returns The settings, or null when the store is not public (archived, or still in setup).
 */
export async function readPublicStore(tx: TenantTransaction): Promise<PublicStore | null> {
  const [store] = await tx.select().from(stores).where(IS_PUBLIC_STORE);
  if (!store?.defaultLanguage || !store.defaultCurrency || !store.primaryMarket) return null;
  const countries = [
    store.primaryMarket,
    ...store.otherMarkets.filter((m) => m !== store.primaryMarket),
  ];
  return {
    id: store.id,
    name: store.name,
    languages: store.languages.length > 0 ? store.languages : [store.defaultLanguage],
    defaultLanguage: store.defaultLanguage,
    defaultCurrency: store.defaultCurrency,
    markets: countries.map((country) => ({ country, currency: MARKET_COUNTRIES[country] })),
    closed: store.lockReason !== null,
  };
}

/**
 * Reads, in the public context, the account and currency of the store being read: what the
 * checkout needs to reserve stock in the account's locations and to price the order (P4-05).
 * Only for the server's own use; never sent to a shopper.
 *
 * @param tx - A public store transaction.
 * @returns The account and the store's currency, or `null` when the store is not public.
 * @see readPublicStore - what shoppers may know.
 */
export async function readPublicStoreAccount(
  tx: TenantTransaction,
): Promise<{ readonly accountId: string; readonly defaultCurrency: StoreCurrency } | null> {
  const [store] = await tx
    .select({ accountId: stores.accountId, defaultCurrency: stores.defaultCurrency })
    .from(stores)
    .where(IS_PUBLIC_STORE);
  return store?.defaultCurrency
    ? { accountId: store.accountId, defaultCurrency: store.defaultCurrency }
    : null;
}
