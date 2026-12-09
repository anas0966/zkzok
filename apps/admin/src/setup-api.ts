/**
 * GraphQL operations of the setup wizard (screens 03–06), typed for the admin.
 * @module admin
 */
import type {
  BillingInterval,
  Industry,
  MarketCountry,
  SellingStage,
  StoreCurrency,
  StorefrontLanguage,
  StorePlanId,
  StoreStatus,
} from '@zkzok/core/stores/catalog';
import type { SubdomainProblem } from '@zkzok/core/stores/subdomain';
import { requestGraphql } from './graphql-client.ts';

/** Where a store is in the wizard. */
export type SetupStep = 'markets' | 'plan' | 'done';

/** A store as the wizard reads it. */
export interface SetupStore {
  readonly id: string;
  /** The account that owns it (team screens list its stores). */
  readonly accountId: string;
  readonly name: string;
  readonly subdomain: string;
  readonly address: string;
  readonly industry: Industry;
  readonly country: MarketCountry;
  readonly sellingStage: SellingStage;
  readonly setupStep: SetupStep;
  readonly languages: readonly StorefrontLanguage[];
  readonly defaultLanguage: StorefrontLanguage | null;
  readonly currencies: readonly StoreCurrency[];
  readonly defaultCurrency: StoreCurrency | null;
  readonly primaryMarket: MarketCountry | null;
  readonly otherMarkets: readonly MarketCountry[];
  readonly plan: StorePlanId | null;
  readonly billingInterval: BillingInterval | null;
  readonly trialEndsAt: string | null;
  /** Setup, trial, active or archived (screens 07 and 08). */
  readonly status: StoreStatus;
  readonly archivedAt: string | null;
}

/** Screen 03. */
export interface StoreDetails {
  readonly name: string;
  readonly subdomain: string;
  readonly industry: Industry;
  readonly country: MarketCountry;
  readonly sellingStage: SellingStage;
}

/** Screen 04. */
export interface StoreMarkets {
  readonly languages: readonly StorefrontLanguage[];
  readonly defaultLanguage: StorefrontLanguage;
  readonly currencies: readonly StoreCurrency[];
  readonly defaultCurrency: StoreCurrency;
  readonly primaryMarket: MarketCountry;
  readonly otherMarkets: readonly MarketCountry[];
}

/** What the wizard needs besides the store. */
export interface SetupOptions {
  readonly storefrontDomain: string;
  readonly trialDays: number;
  readonly yearlyDiscountPercent: number;
  readonly plans: readonly { id: StorePlanId; monthlyPriceUsd: number; popular: boolean }[];
}

const STORE_FIELDS = `id accountId status archivedAt name subdomain address industry country sellingStage setupStep languages
  defaultLanguage currencies defaultCurrency primaryMarket otherMarkets plan billingInterval trialEndsAt`;

/**
 * Lists the signed-in person's stores (the guard sends people without one to the wizard).
 *
 * @returns The stores, oldest first.
 * @throws GraphqlRequestError when signed out or unreachable.
 */
export async function fetchMyStores(): Promise<readonly SetupStore[]> {
  const result = await requestGraphql<{ myStores: SetupStore[] }>(
    `{ myStores { ${STORE_FIELDS} } }`,
  );
  return result.myStores;
}

/**
 * Reads one of the person's stores.
 *
 * @param id - The store.
 * @returns The store, or `null` when it is not theirs.
 * @throws GraphqlRequestError when unreachable.
 */
export async function fetchSetupStore(id: string): Promise<SetupStore | null> {
  const result = await requestGraphql<{ store: SetupStore | null }>(
    `query ($id: ID!) { store(id: $id) { ${STORE_FIELDS} } }`,
    { id },
  );
  return result.store;
}

/**
 * Reads the plans, trial length and store domain.
 *
 * @returns The setup options.
 * @throws GraphqlRequestError when unreachable.
 */
export async function fetchSetupOptions(): Promise<SetupOptions> {
  const result = await requestGraphql<{ setupOptions: SetupOptions }>(
    '{ setupOptions { storefrontDomain trialDays yearlyDiscountPercent plans { id monthlyPriceUsd popular } } }',
  );
  return result.setupOptions;
}

/**
 * Asks whether an address is free (rules and the platform-wide registry).
 *
 * @param subdomain - The typed address.
 * @returns The normalised address and why it cannot be used, `null` when free.
 * @throws GraphqlRequestError e.g. `RATE_LIMITED`.
 */
export async function checkSubdomain(
  subdomain: string,
): Promise<{ subdomain: string; problem: SubdomainProblem | null }> {
  const result = await requestGraphql<{
    subdomainAvailability: { subdomain: string; problem: SubdomainProblem | null };
  }>(
    'query ($subdomain: String!) { subdomainAvailability(subdomain: $subdomain) { subdomain problem } }',
    { subdomain },
  );
  return result.subdomainAvailability;
}

/**
 * Screen 03: creates the store, or saves its details when it exists.
 *
 * @param input - The details.
 * @param storeId - The store when editing it.
 * @param accountId - For a new store: the account to add it to (one the person owns).
 * @returns The store.
 * @throws GraphqlRequestError `SUBDOMAIN_TAKEN`, `VALIDATION`, `NOT_FOUND`, `FORBIDDEN`.
 */
export async function saveStoreDetails(
  input: StoreDetails,
  storeId?: string,
  accountId?: string,
): Promise<SetupStore> {
  if (storeId) {
    const result = await requestGraphql<{ updateStoreDetails: SetupStore }>(
      `mutation ($id: ID!, $input: StoreDetailsInput!) { updateStoreDetails(storeId: $id, input: $input) { ${STORE_FIELDS} } }`,
      { id: storeId, input },
    );
    return result.updateStoreDetails;
  }
  const result = await requestGraphql<{ createStore: SetupStore }>(
    `mutation ($input: StoreDetailsInput!, $accountId: ID) { createStore(input: $input, accountId: $accountId) { ${STORE_FIELDS} } }`,
    { input, ...(accountId ? { accountId } : {}) },
  );
  return result.createStore;
}

/**
 * Screen 04: saves languages, currencies and markets.
 *
 * @param storeId - The store.
 * @param input - Markets.
 * @returns The store, now at the plan step.
 * @throws GraphqlRequestError `VALIDATION`, `NOT_FOUND`.
 */
export async function saveStoreMarkets(storeId: string, input: StoreMarkets): Promise<SetupStore> {
  const result = await requestGraphql<{ updateStoreMarkets: SetupStore }>(
    `mutation ($id: ID!, $input: StoreMarketsInput!) { updateStoreMarkets(storeId: $id, input: $input) { ${STORE_FIELDS} } }`,
    { id: storeId, input },
  );
  return result.updateStoreMarkets;
}

/**
 * Screen 05: records the plan and starts the trial.
 *
 * @param storeId - The store.
 * @param plan - The plan.
 * @param billingInterval - Monthly or yearly.
 * @returns The store, now done.
 * @throws GraphqlRequestError `STEP_ORDER`, `NOT_FOUND`.
 */
export async function saveStorePlan(
  storeId: string,
  plan: StorePlanId,
  billingInterval: BillingInterval,
): Promise<SetupStore> {
  const result = await requestGraphql<{ chooseStorePlan: SetupStore }>(
    `mutation ($id: ID!, $input: StorePlanInput!) { chooseStorePlan(storeId: $id, input: $input) { ${STORE_FIELDS} } }`,
    { id: storeId, input: { plan, billingInterval } },
  );
  return result.chooseStorePlan;
}

/**
 * Archives a store (screen 07, owners only): it leaves the lists until restored.
 *
 * @param storeId - The store.
 * @returns The store.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function archiveAccountStore(storeId: string): Promise<SetupStore> {
  const result = await requestGraphql<{ archiveStore: SetupStore }>(
    `mutation ($id: ID!) { archiveStore(storeId: $id) { ${STORE_FIELDS} } }`,
    { id: storeId },
  );
  return result.archiveStore;
}

/**
 * Restores an archived store (screen 07, owners only).
 *
 * @param storeId - The store.
 * @returns The store.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function restoreAccountStore(storeId: string): Promise<SetupStore> {
  const result = await requestGraphql<{ restoreStore: SetupStore }>(
    `mutation ($id: ID!) { restoreStore(storeId: $id) { ${STORE_FIELDS} } }`,
    { id: storeId },
  );
  return result.restoreStore;
}
