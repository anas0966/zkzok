/**
 * Test and seed support (not for the apps): a store set up the way the setup wizard leaves
 * it, so tests (core's catalog tests) and seeds (the storefront's end-to-end store, P3-04a)
 * start from the same place.
 * @module core
 */
import type { DatabaseClient } from '@zkzok/db';
import { chooseStorePlan, createStore, updateStoreMarkets } from '../modules/stores/index.ts';

/**
 * Creates a store and takes it through the wizard: Arabic by default plus English, JOD,
 * Jordan then Saudi Arabia, and the pro plan.
 *
 * @param client - The database.
 * @param owner - Who creates it (their first account is created when they have none).
 * @param store - Its name and subdomain.
 * @param store.name - The store's name.
 * @param store.subdomain - Its subdomain (must be free).
 * @param accountId - The account to create it in, if not the owner's first.
 * @returns The store's id and its account.
 * @see createStore - screen 03.
 * @see updateStoreMarkets - screen 04.
 * @see chooseStorePlan - screen 05.
 */
export async function createSetUpStore(
  client: DatabaseClient,
  owner: string,
  store: { readonly name: string; readonly subdomain: string },
  accountId?: string,
): Promise<{ readonly storeId: string; readonly accountId: string }> {
  const created = await createStore(
    client,
    owner,
    { ...store, industry: 'fashion', country: 'JO', sellingStage: 'starting' },
    accountId,
  );
  await updateStoreMarkets(client, owner, created.id, {
    languages: ['ar', 'en'],
    defaultLanguage: 'ar',
    currencies: ['JOD'],
    defaultCurrency: 'JOD',
    primaryMarket: 'JO',
    otherMarkets: ['SA'],
  });
  await chooseStorePlan(client, owner, created.id, { plan: 'pro', billingInterval: 'monthly' });
  return { storeId: created.id, accountId: created.accountId };
}
