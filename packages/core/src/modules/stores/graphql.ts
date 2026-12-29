/**
 * The stores module's part of the admin GraphQL API (screens 03–06): the Store type, the
 * setup options, the address check, and one mutation per wizard step. Every field needs a
 * session (`signedIn`); a store outside the person's accounts reads as `null`.
 * @module stores
 */
import { GraphQLError } from 'graphql';
import {
  builder,
  readAuditOrigin,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runAudited } from '../audit/index.ts';
import {
  BILLING_INTERVALS,
  INDUSTRIES,
  MARKET_COUNTRY_CODES,
  SELLING_STAGES,
  STORE_CURRENCIES,
  STORE_PLANS,
  STORE_LOCK_REASONS,
  STORE_STATUSES,
  STOREFRONT_LANGUAGES,
  TRIAL_DAYS,
  YEARLY_DISCOUNT_PERCENT,
  readStoreStatus,
} from './catalog.ts';
import { SETUP_STEPS } from './schema.ts';
import {
  archiveStore,
  checkSubdomainAvailability,
  restoreStore,
  chooseStorePlan,
  createStore,
  findUserStore,
  listUserStores,
  updateStoreDetails,
  updateStoreMarkets,
  type Store,
} from './service.ts';

/** Address checks per client: enough to type comfortably, too few to list addresses. */
const SUBDOMAIN_CHECK_LIMIT = { window: 60, max: 60 } as const;

const IndustryEnum = builder.enumType('Industry', { values: INDUSTRIES });
const SellingStageEnum = builder.enumType('SellingStage', { values: SELLING_STAGES });
export const LanguageEnum = builder.enumType('StorefrontLanguage', {
  values: STOREFRONT_LANGUAGES,
});
export const CurrencyEnum = builder.enumType('Currency', { values: STORE_CURRENCIES });
export const CountryEnum = builder.enumType('Country', { values: MARKET_COUNTRY_CODES });
const PlanEnum = builder.enumType('Plan', { values: STORE_PLANS.map((plan) => plan.id) });
const IntervalEnum = builder.enumType('BillingInterval', { values: BILLING_INTERVALS });
const SetupStepEnum = builder.enumType('SetupStep', { values: SETUP_STEPS });
const SubdomainProblemEnum = builder.enumType('SubdomainProblem', {
  values: ['tooShort', 'tooLong', 'invalidCharacters', 'edgeHyphen', 'reserved', 'taken'] as const,
});

const StoreStatusEnum = builder.enumType('StoreStatus', { values: STORE_STATUSES });

const StoreLockReasonEnum = builder.enumType('StoreLockReason', {
  description: 'Why billing closed a store (P5-12): its storefront shows “back soon”.',
  values: STORE_LOCK_REASONS,
});

export const StoreType = builder.objectRef<Store>('Store').implement({
  description: 'A store in one of the signed-in person’s accounts.',
  fields: (t) => ({
    id: t.exposeID('id'),
    accountId: t.exposeID('accountId'),
    name: t.exposeString('name'),
    subdomain: t.exposeString('subdomain'),
    address: t.string({
      description: 'Full storefront host, e.g. urbanthreads.zkzok.com.',
      resolve: (store, _args, context) => `${store.subdomain}.${context.storefrontDomain}`,
    }),
    storefrontUrl: t.string({
      description:
        'The storefront’s address: its primary domain (P3-08a), else https://urbanthreads.zkzok.com.',
      resolve: (store, _args, context) => {
        const free = context.buildStorefrontUrl(store.subdomain);
        if (!store.primaryHost) return free;
        // The primary domain, served as the free address is (its scheme and, locally, its port).
        const url = new URL(free);
        url.hostname = store.primaryHost;
        return url.origin;
      },
    }),
    industry: t.field({ type: IndustryEnum, resolve: (store) => store.industry }),
    country: t.field({ type: CountryEnum, resolve: (store) => store.country }),
    sellingStage: t.field({ type: SellingStageEnum, resolve: (store) => store.sellingStage }),
    setupStep: t.field({ type: SetupStepEnum, resolve: (store) => store.setupStep }),
    languages: t.field({ type: [LanguageEnum], resolve: (store) => store.languages }),
    defaultLanguage: t.field({
      type: LanguageEnum,
      nullable: true,
      resolve: (store) => store.defaultLanguage,
    }),
    currencies: t.field({ type: [CurrencyEnum], resolve: (store) => store.currencies }),
    defaultCurrency: t.field({
      type: CurrencyEnum,
      nullable: true,
      resolve: (store) => store.defaultCurrency,
    }),
    primaryMarket: t.field({
      type: CountryEnum,
      nullable: true,
      resolve: (store) => store.primaryMarket,
    }),
    otherMarkets: t.field({ type: [CountryEnum], resolve: (store) => store.otherMarkets }),
    plan: t.field({ type: PlanEnum, nullable: true, resolve: (store) => store.plan }),
    billingInterval: t.field({
      type: IntervalEnum,
      nullable: true,
      resolve: (store) => store.billingInterval,
    }),
    trialEndsAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (store) => store.trialEndsAt,
    }),
    createdAt: t.field({ type: 'DateTime', resolve: (store) => store.createdAt }),
    archivedAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (store) => store.archivedAt,
    }),
    lockReason: t.field({
      type: StoreLockReasonEnum,
      nullable: true,
      description: 'Why the store is closed for its subscription, or null while open (78).',
      resolve: (store) => store.lockReason,
    }),
    status: t.field({
      type: StoreStatusEnum,
      description: 'Setup, trial, active or archived (screens 07 and 08).',
      resolve: (store) => readStoreStatus(store),
    }),
  }),
});

/** One plan on screen 05. */
const PlanType = builder.objectRef<(typeof STORE_PLANS)[number]>('PlanOption').implement({
  fields: (t) => ({
    id: t.field({ type: PlanEnum, resolve: (plan) => plan.id }),
    monthlyPriceUsd: t.exposeFloat('monthlyPriceUsd'),
    popular: t.exposeBoolean('popular'),
  }),
});

/** What the wizard needs from the server besides the store. */
const SetupOptionsType = builder.objectRef<{ storefrontDomain: string }>('SetupOptions').implement({
  fields: (t) => ({
    storefrontDomain: t.exposeString('storefrontDomain'),
    trialDays: t.int({ resolve: () => TRIAL_DAYS }),
    yearlyDiscountPercent: t.int({ resolve: () => YEARLY_DISCOUNT_PERCENT }),
    plans: t.field({ type: [PlanType], resolve: () => STORE_PLANS }),
  }),
});

const SubdomainAvailabilityType = builder
  .objectRef<{ subdomain: string; problem: string | null }>('SubdomainAvailability')
  .implement({
    fields: (t) => ({
      subdomain: t.exposeString('subdomain'),
      available: t.boolean({ resolve: (result) => result.problem === null }),
      problem: t.field({
        type: SubdomainProblemEnum,
        nullable: true,
        resolve: (result) => result.problem as never,
      }),
    }),
  });

const StoreDetailsInput = builder.inputType('StoreDetailsInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    subdomain: t.string({ required: true }),
    industry: t.field({ type: IndustryEnum, required: true }),
    country: t.field({ type: CountryEnum, required: true }),
    sellingStage: t.field({ type: SellingStageEnum, required: true }),
  }),
});

const StoreMarketsInput = builder.inputType('StoreMarketsInput', {
  fields: (t) => ({
    languages: t.field({ type: [LanguageEnum], required: true }),
    defaultLanguage: t.field({ type: LanguageEnum, required: true }),
    currencies: t.field({ type: [CurrencyEnum], required: true }),
    defaultCurrency: t.field({ type: CurrencyEnum, required: true }),
    primaryMarket: t.field({ type: CountryEnum, required: true }),
    otherMarkets: t.field({ type: [CountryEnum], required: true }),
  }),
});

const StorePlanInput = builder.inputType('StorePlanInput', {
  fields: (t) => ({
    plan: t.field({ type: PlanEnum, required: true }),
    billingInterval: t.field({ type: IntervalEnum, required: true }),
  }),
});

builder.queryFields((t) => ({
  myStores: t.field({
    type: [StoreType],
    description: 'Stores the signed-in person can see in their accounts, oldest first.',
    authScopes: { signedIn: true },
    resolve: async (_root, _args, context) => {
      const { viewer, database, access } = requireViewer(context);
      const stores = await listUserStores(database, viewer.userId);
      // Owners see every store of their accounts; members only those they hold a role in.
      const visible = await Promise.all(
        stores.map(async (store) => (await access?.store(store.id)) != null),
      );
      return stores.filter((_store, index) => visible[index]);
    },
  }),
  store: t.field({
    type: StoreType,
    nullable: true,
    authScopes: { signedIn: true },
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, context) => {
      const { viewer, database, access } = requireViewer(context);
      // A store the person holds no role in reads as missing.
      if (!(await access?.store(id))) return null;
      return findUserStore(database, viewer.userId, id);
    },
  }),
  setupOptions: t.field({
    type: SetupOptionsType,
    authScopes: { signedIn: true },
    resolve: (_root, _args, context) => ({ storefrontDomain: context.storefrontDomain }),
  }),
  subdomainAvailability: t.field({
    type: SubdomainAvailabilityType,
    authScopes: { signedIn: true },
    args: { subdomain: t.arg.string({ required: true }) },
    resolve: async (_root, { subdomain }, context) => {
      const { database, consumeRateLimit } = requireViewer(context);
      const decision = await consumeRateLimit('subdomain-check', SUBDOMAIN_CHECK_LIMIT);
      if (!decision.allowed) {
        throw new GraphQLError('Too many checks.', { extensions: { code: 'RATE_LIMITED' } });
      }
      return checkSubdomainAvailability(database, subdomain);
    },
  }),
}));

builder.mutationFields((t) => ({
  createStore: t.field({
    type: StoreType,
    description: 'Screen 03: creates a store (and the first account).',
    authScopes: { signedIn: true },
    args: {
      input: t.arg({ type: StoreDetailsInput, required: true }),
      accountId: t.arg.id({
        description: 'The account to add it to (one the person owns); the first one when omitted.',
      }),
    },
    resolve: (_root, { input, accountId }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => createStore(client, signedIn.viewer.userId, input, accountId ?? undefined),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.created',
          details: { storeName: store.name },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  updateStoreDetails: t.field({
    type: StoreType,
    authScopes: (_root, { storeId }) => ({
      storeAccess: { id: storeId, area: 'settings', access: 'edit' },
    }),
    args: {
      storeId: t.arg.id({ required: true }),
      input: t.arg({ type: StoreDetailsInput, required: true }),
    },
    resolve: (_root, { storeId, input }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => updateStoreDetails(client, signedIn.viewer.userId, storeId, input),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.detailsUpdated',
          details: { storeName: store.name },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  updateStoreMarkets: t.field({
    type: StoreType,
    description: 'Screen 04: languages, currencies and markets.',
    authScopes: (_root, { storeId }) => ({
      storeAccess: { id: storeId, area: 'settings', access: 'edit' },
    }),
    args: {
      storeId: t.arg.id({ required: true }),
      input: t.arg({ type: StoreMarketsInput, required: true }),
    },
    resolve: (_root, { storeId, input }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => updateStoreMarkets(client, signedIn.viewer.userId, storeId, input),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.marketsUpdated',
          details: {
            storeName: store.name,
            languages: store.languages,
            currencies: store.currencies,
          },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  chooseStorePlan: t.field({
    type: StoreType,
    description: 'Screen 05: the plan and its free trial; finishes the wizard.',
    authScopes: (_root, { storeId }) => ({
      storeAccess: { id: storeId, area: 'settings', access: 'edit' },
    }),
    args: {
      storeId: t.arg.id({ required: true }),
      input: t.arg({ type: StorePlanInput, required: true }),
    },
    resolve: (_root, { storeId, input }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => chooseStorePlan(client, signedIn.viewer.userId, storeId, input),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.planChosen',
          details: {
            storeName: store.name,
            plan: store.plan,
            billingInterval: store.billingInterval,
          },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  archiveStore: t.field({
    type: StoreType,
    description: 'Screen 07: hides a store from lists and freezes its settings (owners only).',
    authScopes: { signedIn: true },
    args: { storeId: t.arg.id({ required: true }) },
    resolve: (_root, { storeId }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => archiveStore(client, signedIn.viewer.userId, storeId),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.archived',
          details: { storeName: store.name },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  restoreStore: t.field({
    type: StoreType,
    description: 'Screen 07: brings an archived store back (owners only).',
    authScopes: { signedIn: true },
    args: { storeId: t.arg.id({ required: true }) },
    resolve: (_root, { storeId }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => restoreStore(client, signedIn.viewer.userId, storeId),
        (store) => ({
          accountId: store.accountId,
          storeIds: [store.id],
          action: 'store.restored',
          details: { storeName: store.name },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
}));

/**
 * Marks the stores module's GraphQL types as registered; importing this file adds them to
 * the shared builder, and `createGraphqlSchema` calls this to make that explicit.
 *
 * @returns The names of the root fields this module adds.
 */
export function registerStoreGraphql(): readonly string[] {
  return [
    'myStores',
    'store',
    'setupOptions',
    'subdomainAvailability',
    'createStore',
    'updateStoreDetails',
    'updateStoreMarkets',
    'chooseStorePlan',
    'archiveStore',
    'restoreStore',
  ];
}
