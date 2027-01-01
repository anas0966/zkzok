/**
 * GraphQL operations of the setup wizard (screens 03–06), typed for the admin.
 * @module admin
 */
import type { BillingInterval, StorePlanId } from '@zkzok/core/stores/catalog';
import { requestGraphql, startGraphqlRequestEarly } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

/** What the wizard and the hub read of a store. */
const STORE_FIELDS = parseGraphql(`
  fragment StoreFields on Store {
    id accountId status archivedAt name subdomain address storefrontUrl industry country sellingStage
    setupStep languages defaultLanguage currencies defaultCurrency primaryMarket otherMarkets
    plan billingInterval trialEndsAt
  }
`);

/** A store as the wizard and the hub read it. */
export type SetupStore = ResultOf<typeof STORE_FIELDS>;

/** Where a store is in the wizard. */
export type SetupStep = SetupStore['setupStep'];

const MY_STORES = parseGraphql(`{ myStores { ...StoreFields } }`, [STORE_FIELDS]);

const STORE = parseGraphql(`query Store($id: ID!) { store(id: $id) { ...StoreFields } }`, [
  STORE_FIELDS,
]);

const SETUP_OPTIONS = parseGraphql(`
  {
    setupOptions { storefrontDomain trialDays yearlyDiscountPercent plans { id monthlyPriceUsd popular } }
    billingPlans { id monthlyCents }
  }
`);

/** What the wizard needs besides the store. */
export type SetupOptions = ResultOf<typeof SETUP_OPTIONS>['setupOptions'];

const SUBDOMAIN_AVAILABILITY = parseGraphql(`
  query SubdomainAvailability($subdomain: String!) {
    subdomainAvailability(subdomain: $subdomain) { subdomain problem }
  }
`);

const UPDATE_DETAILS = parseGraphql(
  `mutation UpdateStoreDetails($id: ID!, $input: StoreDetailsInput!) {
    updateStoreDetails(storeId: $id, input: $input) { ...StoreFields }
  }`,
  [STORE_FIELDS],
);

const CREATE_STORE = parseGraphql(
  `mutation CreateStore($input: StoreDetailsInput!, $accountId: ID) {
    createStore(input: $input, accountId: $accountId) { ...StoreFields }
  }`,
  [STORE_FIELDS],
);

/** Screen 03. */
export type StoreDetails = VariablesOf<typeof CREATE_STORE>['input'];

const UPDATE_MARKETS = parseGraphql(
  `mutation UpdateStoreMarkets($id: ID!, $input: StoreMarketsInput!) {
    updateStoreMarkets(storeId: $id, input: $input) { ...StoreFields }
  }`,
  [STORE_FIELDS],
);

/** Screen 04. */
export type StoreMarkets = VariablesOf<typeof UPDATE_MARKETS>['input'];

const CHOOSE_PLAN = parseGraphql(
  `mutation ChooseStorePlan($id: ID!, $input: StorePlanInput!) {
    chooseStorePlan(storeId: $id, input: $input) { ...StoreFields }
  }`,
  [STORE_FIELDS],
);

const ARCHIVE_STORE = parseGraphql(
  `mutation ArchiveStore($id: ID!) { archiveStore(storeId: $id) { ...StoreFields } }`,
  [STORE_FIELDS],
);

const RESTORE_STORE = parseGraphql(
  `mutation RestoreStore($id: ID!) { restoreStore(storeId: $id) { ...StoreFields } }`,
  [STORE_FIELDS],
);

/**
 * Lists the signed-in person's stores (the guard sends people without one to the wizard).
 *
 * @returns The stores, oldest first.
 * @throws GraphqlRequestError when signed out or unreachable.
 */
export async function fetchMyStores(): Promise<readonly SetupStore[]> {
  const result = await requestGraphql(MY_STORES);
  return result.myStores;
}

/**
 * Sends the person's stores read from the early entry (P4-01); `fetchMyStores` then uses its
 * answer.
 *
 * @returns Nothing; the answer waits for `fetchMyStores`.
 * @see fetchMyStores - the same read.
 */
export function startMyStoresReadEarly(): void {
  startGraphqlRequestEarly(MY_STORES);
}

/**
 * Reads one of the person's stores.
 *
 * @param id - The store.
 * @returns The store, or `null` when it is not theirs.
 * @throws GraphqlRequestError when unreachable.
 */
export async function fetchSetupStore(id: string): Promise<SetupStore | null> {
  const result = await requestGraphql(STORE, { id });
  return result.store;
}

/**
 * Reads the plans (at their published prices), trial length and store domain.
 *
 * @returns The setup options.
 * @throws GraphqlRequestError when unreachable.
 */
export async function fetchSetupOptions(): Promise<SetupOptions> {
  const result = await requestGraphql(SETUP_OPTIONS);
  // The plans' prices as the platform published them (P5-12, 130): what billing charges.
  return {
    ...result.setupOptions,
    plans: result.setupOptions.plans.map((plan) => {
      const published = result.billingPlans.find((billed) => billed.id === plan.id);
      return published ? { ...plan, monthlyPriceUsd: published.monthlyCents / 100 } : plan;
    }),
  };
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
): Promise<ResultOf<typeof SUBDOMAIN_AVAILABILITY>['subdomainAvailability']> {
  const result = await requestGraphql(SUBDOMAIN_AVAILABILITY, { subdomain });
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
    const result = await requestGraphql(UPDATE_DETAILS, { id: storeId, input });
    return result.updateStoreDetails;
  }
  const result = await requestGraphql(CREATE_STORE, { input, ...(accountId ? { accountId } : {}) });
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
  const result = await requestGraphql(UPDATE_MARKETS, { id: storeId, input });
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
  const result = await requestGraphql(CHOOSE_PLAN, {
    id: storeId,
    input: { plan, billingInterval },
  });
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
  const result = await requestGraphql(ARCHIVE_STORE, { id: storeId });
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
  const result = await requestGraphql(RESTORE_STORE, { id: storeId });
  return result.restoreStore;
}
