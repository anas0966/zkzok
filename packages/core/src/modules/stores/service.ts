/**
 * Services of the stores module for the setup wizard (screens 03–06): create a store (and
 * the person's first account), save each step, and check addresses. Every read and write
 * runs in the store's account context (ADR-0014); a store outside the person's accounts is
 * "not found".
 * @module stores
 */
import {
  createAccountForOwner,
  findAccountMemberRole,
  listUserAccountIds,
} from '../accounts/index.ts';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { ServiceError, isUniqueViolation, parseServiceInput } from '../../errors.ts';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  BILLING_INTERVALS,
  INDUSTRIES,
  MARKET_COUNTRY_CODES,
  SELLING_STAGES,
  STORE_CURRENCIES,
  STORE_PLANS,
  STOREFRONT_LANGUAGES,
  TRIAL_DAYS,
  type BillingInterval,
  type StoreLockReason,
} from './catalog.ts';
import { stores, storeSubdomains } from './schema.ts';
import { findSubdomainProblem, normalizeSubdomain, type SubdomainProblem } from './subdomain.ts';

/** A store as the services return it. */
export type Store = typeof stores.$inferSelect;

/** Why a setup request was refused; GraphQL passes `code` and `field` to the admin. */
export type StoreSetupErrorCode =
  'VALIDATION' | 'SUBDOMAIN_TAKEN' | 'NOT_FOUND' | 'STEP_ORDER' | 'FORBIDDEN' | 'ARCHIVED';

/** A refused setup request. */
export class StoreSetupError extends ServiceError<StoreSetupErrorCode> {}

/** A subdomain: normalised, then the wizard's rules. */
const SUBDOMAIN = z
  .string()
  .transform(normalizeSubdomain)
  .refine((value) => findSubdomainProblem(value) === null);

/** Screen 03. */
const STORE_DETAILS = z.object({
  name: z.string().trim().min(1).max(80),
  subdomain: SUBDOMAIN,
  industry: z.enum(INDUSTRIES),
  country: z.enum(MARKET_COUNTRY_CODES),
  sellingStage: z.enum(SELLING_STAGES),
});
export type StoreDetailsInput = z.input<typeof STORE_DETAILS>;

/** Screen 04: defaults must be among the chosen ones, and the primary market not repeated. */
const STORE_MARKETS = z
  .object({
    languages: z.array(z.enum(STOREFRONT_LANGUAGES)).min(1),
    defaultLanguage: z.enum(STOREFRONT_LANGUAGES),
    currencies: z.array(z.enum(STORE_CURRENCIES)).min(1),
    defaultCurrency: z.enum(STORE_CURRENCIES),
    primaryMarket: z.enum(MARKET_COUNTRY_CODES),
    otherMarkets: z.array(z.enum(MARKET_COUNTRY_CODES)),
  })
  .refine((input) => input.languages.includes(input.defaultLanguage), { path: ['defaultLanguage'] })
  .refine((input) => input.currencies.includes(input.defaultCurrency), {
    path: ['defaultCurrency'],
  })
  .refine((input) => !input.otherMarkets.includes(input.primaryMarket), { path: ['otherMarkets'] })
  .transform((input) => ({
    ...input,
    languages: [...new Set(input.languages)],
    currencies: [...new Set(input.currencies)],
    otherMarkets: [...new Set(input.otherMarkets)],
  }));
export type StoreMarketsInput = z.input<typeof STORE_MARKETS>;

/** Screen 05. */
const STORE_PLAN = z.object({
  plan: z.enum(STORE_PLANS.map((plan) => plan.id) as [string, ...string[]]),
  billingInterval: z.enum(BILLING_INTERVALS),
});
export type StorePlanInput = z.input<typeof STORE_PLAN>;

/**
 * Finds which of the person's accounts holds a store, and the store.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns The account id and store, or `null` when not theirs (or missing).
 */
async function findStoreWithAccount(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<{ accountId: string; store: Store } | null> {
  if (!z.uuid().safeParse(storeId).success) return null;
  // One query whatever the number of accounts: the members' read policy only returns a
  // store of the person's accounts (P2-01).
  const [store] = await runInTenantContext(client, { userId }, (tx) =>
    tx.select().from(stores).where(eq(stores.id, storeId)),
  );
  return store ? { accountId: store.accountId, store } : null;
}

/**
 * Finds a store the person may change: theirs, and not archived.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns The account id and store.
 * @throws StoreSetupError `NOT_FOUND`, or `ARCHIVED` until it is restored.
 */
async function findEditableStore(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<{ accountId: string; store: Store }> {
  const found = await findStoreWithAccount(client, userId, storeId);
  if (!found) throw new StoreSetupError('NOT_FOUND');
  if (found.store.archivedAt !== null) throw new StoreSetupError('ARCHIVED');
  return found;
}

/**
 * Finds which of the person's accounts holds a store (permissions evaluate roles there).
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns The account id, or `null` when the store is not in any of their accounts.
 * @see findUserStore - the store itself.
 */
export async function findUserStoreAccount(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<string | null> {
  return (await findStoreWithAccount(client, userId, storeId))?.accountId ?? null;
}

/**
 * Lists the stores in all of the person's accounts: by account (oldest membership first),
 * then oldest first, with one query for the stores whatever the number of accounts (P2-01).
 *
 * @param client - The database client.
 * @param userId - The person.
 * @returns The stores.
 * @see findUserStore - one store.
 */
export async function listUserStores(client: DatabaseClient, userId: string): Promise<Store[]> {
  const accountOrder = await listUserAccountIds(client, userId);
  if (accountOrder.length === 0) return [];
  // One query for every account's stores (P2-01). The filter uses the account index; the
  // members' read policy then checks only those rows, never the whole table.
  const found = await runInTenantContext(client, { userId }, (tx) =>
    tx
      .select()
      .from(stores)
      .where(inArray(stores.accountId, accountOrder))
      .orderBy(stores.createdAt),
  );
  const findAccountRank = (accountId: string) => accountOrder.indexOf(accountId);
  return found
    .filter((store) => findAccountRank(store.accountId) >= 0)
    .sort((first, second) => findAccountRank(first.accountId) - findAccountRank(second.accountId));
}

/** A store as lists of names show it (team, invitations). */
export interface StoreName {
  readonly id: string;
  readonly name: string;
}

/**
 * Lists an account's stores by name, oldest first, in the account's context. The caller has
 * checked the asker's link to the account (a member, or an invitation's token).
 *
 * @param client - The database client.
 * @param accountId - The account.
 * @returns Ids and names.
 * @see listUserStores - a person's stores in full.
 */
export async function listAccountStoreNames(
  client: DatabaseClient,
  accountId: string,
): Promise<StoreName[]> {
  return runInTenantContext(client, { accountId }, (tx) =>
    tx
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(eq(stores.accountId, accountId))
      .orderBy(stores.createdAt),
  );
}

/**
 * Reads one of the person's stores.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns The store, or `null` when it is not theirs (never revealing that it exists).
 */
export async function findUserStore(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<Store | null> {
  return (await findStoreWithAccount(client, userId, storeId))?.store ?? null;
}

/** Where a store's audit event goes: its account, the store, and its name for the log. */
export interface StoreAuditTarget {
  readonly accountId: string;
  readonly storeIds: readonly string[];
  readonly details: { readonly storeName: string };
}

/**
 * Reads where an action in a store is recorded (P2-11): the store's account, the store
 * itself (so only people who see it see the event), and its name as it is now.
 *
 * @param client - The database client (the action's transaction).
 * @param userId - The person who acted.
 * @param storeId - The store.
 * @returns The target, to spread into an audit event with its action and details.
 * @throws StoreSetupError `NOT_FOUND` when the store is not theirs (the action would have
 *   been refused first).
 * @see findUserStore - the store.
 */
export async function readStoreAuditTarget(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreAuditTarget> {
  const found = await findStoreWithAccount(client, userId, storeId);
  if (!found) throw new StoreSetupError('NOT_FOUND');
  return {
    accountId: found.accountId,
    storeIds: [storeId],
    details: { storeName: found.store.name },
  };
}

/**
 * Checks a subdomain against the rules and the platform-wide registry.
 *
 * @param client - The database client.
 * @param input - The typed address.
 * @returns The normalised subdomain and why it cannot be used (`null` when free).
 */
export async function checkSubdomainAvailability(
  client: DatabaseClient,
  input: string,
): Promise<{ subdomain: string; problem: SubdomainProblem | null }> {
  const subdomain = normalizeSubdomain(input);
  const problem = findSubdomainProblem(subdomain);
  if (problem) return { subdomain, problem };
  const [taken] = await client.db
    .select({ subdomain: storeSubdomains.subdomain })
    .from(storeSubdomains)
    .where(eq(storeSubdomains.subdomain, subdomain));
  return { subdomain, problem: taken ? 'taken' : null };
}

/**
 * Screen 03: creates a store, and the person's first account when they have none. The
 * address is claimed in the same transaction as the store.
 *
 * @param client - The database client.
 * @param userId - The person creating it (becomes the account owner).
 * @param input - Name, subdomain, industry, country and selling stage.
 * @param targetAccountId - The account to add it to (the hub's current one); the first
 *   account the person owns, or a new one, when omitted.
 * @returns The store, at the `markets` step.
 * @throws StoreSetupError `VALIDATION`, `SUBDOMAIN_TAKEN`, or `FORBIDDEN` for an account
 *   they do not own.
 * @see createAccountForOwner - the first account.
 */
export async function createStore(
  client: DatabaseClient,
  userId: string,
  input: StoreDetailsInput,
  targetAccountId?: string,
): Promise<Store> {
  const details = parseServiceInput(
    STORE_DETAILS,
    input,
    (field) => new StoreSetupError('VALIDATION', field),
  );
  // Only an account the person owns: a member never adds stores to someone else's account.
  let existing: string | undefined;
  if (targetAccountId !== undefined) {
    const role = z.uuid().safeParse(targetAccountId).success
      ? await findAccountMemberRole(client, userId, targetAccountId)
      : null;
    if (role !== 'owner') throw new StoreSetupError('FORBIDDEN', 'accountId');
    existing = targetAccountId;
  }
  for (const accountId of existing ? [] : await listUserAccountIds(client, userId)) {
    if ((await findAccountMemberRole(client, userId, accountId)) === 'owner') {
      existing = accountId;
      break;
    }
  }
  const accountId =
    existing ?? (await createAccountForOwner(client, { ownerUserId: userId, name: details.name }));
  try {
    return await runInTenantContext(client, { userId, accountId }, async (tx) => {
      await tx.insert(storeSubdomains).values({ subdomain: details.subdomain });
      const [store] = await tx
        .insert(stores)
        .values({ ...details, accountId, createdBy: userId })
        .returning();
      if (!store) throw new Error('store insert returned nothing');
      return store;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new StoreSetupError('SUBDOMAIN_TAKEN', 'subdomain');
    throw error;
  }
}

/**
 * Screen 03 again (from "Back" or settings): saves the details; a new address releases the
 * old one in the same transaction.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - Their store.
 * @param input - The details.
 * @returns The updated store.
 * @throws StoreSetupError `NOT_FOUND`, `ARCHIVED`, `VALIDATION` or `SUBDOMAIN_TAKEN`.
 */
export async function updateStoreDetails(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: StoreDetailsInput,
): Promise<Store> {
  const details = parseServiceInput(
    STORE_DETAILS,
    input,
    (field) => new StoreSetupError('VALIDATION', field),
  );
  const found = await findEditableStore(client, userId, storeId);
  try {
    return await runInTenantContext(client, { userId, accountId: found.accountId }, async (tx) => {
      if (details.subdomain !== found.store.subdomain) {
        await tx.insert(storeSubdomains).values({ subdomain: details.subdomain });
        await tx
          .delete(storeSubdomains)
          .where(eq(storeSubdomains.subdomain, found.store.subdomain));
      }
      const [store] = await tx
        .update(stores)
        .set(details)
        .where(and(eq(stores.id, storeId), eq(stores.accountId, found.accountId)))
        .returning();
      if (!store) throw new StoreSetupError('NOT_FOUND');
      return store;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new StoreSetupError('SUBDOMAIN_TAKEN', 'subdomain');
    throw error;
  }
}

/**
 * Screen 04: saves languages, currencies and markets, and moves the wizard to the plan.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - Their store.
 * @param input - Languages, currencies and markets.
 * @returns The updated store.
 * @throws StoreSetupError `NOT_FOUND`, `ARCHIVED` or `VALIDATION`.
 */
export async function updateStoreMarkets(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: StoreMarketsInput,
): Promise<Store> {
  const markets = parseServiceInput(
    STORE_MARKETS,
    input,
    (field) => new StoreSetupError('VALIDATION', field),
  );
  const found = await findEditableStore(client, userId, storeId);
  const setupStep = found.store.setupStep === 'markets' ? 'plan' : found.store.setupStep;
  const [store] = await runInTenantContext(client, { userId, accountId: found.accountId }, (tx) =>
    tx
      .update(stores)
      .set({ ...markets, setupStep })
      .where(eq(stores.id, storeId))
      .returning(),
  );
  if (!store) throw new StoreSetupError('NOT_FOUND');
  return store;
}

/**
 * Screen 05: records the plan and starts the free trial (no charge before phase 5);
 * completes the wizard. Choosing again keeps the original trial end.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - Their store.
 * @param input - Plan and billing interval.
 * @param now - The current time (tests pass a fixed one).
 * @returns The updated store, at the `done` step.
 * @throws StoreSetupError `NOT_FOUND`, `ARCHIVED`, `VALIDATION` or `STEP_ORDER` (markets not saved yet).
 */
export async function chooseStorePlan(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: StorePlanInput,
  now: Date = new Date(),
): Promise<Store> {
  const choice = parseServiceInput(
    STORE_PLAN,
    input,
    (field) => new StoreSetupError('VALIDATION', field),
  );
  const found = await findEditableStore(client, userId, storeId);
  if (found.store.setupStep === 'markets') throw new StoreSetupError('STEP_ORDER');
  const trialEndsAt =
    found.store.trialEndsAt ?? new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  const [store] = await runInTenantContext(client, { userId, accountId: found.accountId }, (tx) =>
    tx
      .update(stores)
      .set({
        plan: choice.plan as Store['plan'],
        billingInterval: choice.billingInterval,
        trialEndsAt,
        setupStep: 'done',
      })
      .where(eq(stores.id, storeId))
      .returning(),
  );
  if (!store) throw new StoreSetupError('NOT_FOUND');
  return store;
}

/**
 * Archives a store (screen 07): it leaves the lists and switchers, and its settings are
 * frozen until restored. Only an account owner may do it.
 *
 * @param client - The database client.
 * @param userId - The owner.
 * @param storeId - The store.
 * @returns The store.
 * @throws StoreSetupError `NOT_FOUND`, `FORBIDDEN` (not the owner).
 * @see restoreStore - the way back.
 */
export async function archiveStore(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<Store> {
  return setStoreArchived(client, userId, storeId, new Date());
}

/**
 * Restores an archived store (screen 07). Only an account owner may do it.
 *
 * @param client - The database client.
 * @param userId - The owner.
 * @param storeId - The store.
 * @returns The store.
 * @throws StoreSetupError `NOT_FOUND`, `FORBIDDEN` (not the owner).
 * @see archiveStore - the opposite.
 */
export async function restoreStore(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<Store> {
  return setStoreArchived(client, userId, storeId, null);
}

/**
 * Sets or clears a store's archive date, for an owner of its account.
 *
 * @param client - The database client.
 * @param userId - The owner.
 * @param storeId - The store.
 * @param archivedAt - When archived, or `null` to restore.
 * @returns The store.
 * @throws StoreSetupError `NOT_FOUND`, `FORBIDDEN`.
 */
async function setStoreArchived(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  archivedAt: Date | null,
): Promise<Store> {
  const found = await findStoreWithAccount(client, userId, storeId);
  if (!found) throw new StoreSetupError('NOT_FOUND');
  if ((await findAccountMemberRole(client, userId, found.accountId)) !== 'owner') {
    throw new StoreSetupError('FORBIDDEN');
  }
  const [store] = await runInTenantContext(client, { userId, accountId: found.accountId }, (tx) =>
    tx.update(stores).set({ archivedAt }).where(eq(stores.id, storeId)).returning(),
  );
  if (!store) throw new StoreSetupError('NOT_FOUND');
  return store;
}

/**
 * Sets the domain a store's addresses lead to (P3-08a, ADR-0026): one of its active own
 * domains, or null for its free address. The domains module checks the domain first.
 *
 * @param tx - The store's account transaction.
 * @param storeId - The store.
 * @param hostname - The domain, or null.
 * @returns Nothing.
 */
export async function writeStorePrimaryHost(
  tx: TenantTransaction,
  storeId: string,
  hostname: string | null,
): Promise<void> {
  await tx.update(stores).set({ primaryHost: hostname }).where(eq(stores.id, storeId));
}

/** What billing reads of a store (P5-12). */
export interface StoreBillingFacts {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  /** The store's language: its owner's emails about billing are in it (P5-12). */
  readonly defaultLanguage: Store['defaultLanguage'];
  readonly setupStep: string;
  readonly plan: Store['plan'];
  readonly billingInterval: Store['billingInterval'];
  readonly trialEndsAt: Date | null;
  readonly archivedAt: Date | null;
  readonly lockReason: StoreLockReason | null;
}

/**
 * Reads what billing needs of a store, in the account's transaction.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns The facts, or null when the store is not the account's.
 */
export async function readStoreBillingFacts(
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreBillingFacts | null> {
  const [row] = await tx
    .select({
      id: stores.id,
      accountId: stores.accountId,
      name: stores.name,
      defaultLanguage: stores.defaultLanguage,
      setupStep: stores.setupStep,
      plan: stores.plan,
      billingInterval: stores.billingInterval,
      trialEndsAt: stores.trialEndsAt,
      archivedAt: stores.archivedAt,
      lockReason: stores.lockReason,
    })
    .from(stores)
    .where(eq(stores.id, storeId));
  return row ?? null;
}

/**
 * Closes a store for its subscription, or opens it again (P5-12). The storefront learns of it
 * through the store's change (the `stores` table is watched, P3-07).
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @param reason - Why it closes, or null to open it.
 * @param now - The current time.
 */
export async function recordStoreLock(
  tx: TenantTransaction,
  storeId: string,
  reason: StoreLockReason | null,
  now: Date = new Date(),
): Promise<void> {
  await tx
    .update(stores)
    .set(reason ? { lockedAt: now, lockReason: reason } : { lockedAt: null, lockReason: null })
    .where(eq(stores.id, storeId));
}

/**
 * Records the plan a store's subscription moved to (P5-12), so the screens that read the
 * store's plan show it.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @param plan - The plan.
 * @param interval - Monthly or yearly.
 */
export async function recordStorePlan(
  tx: TenantTransaction,
  storeId: string,
  plan: NonNullable<Store['plan']>,
  interval: BillingInterval,
): Promise<void> {
  await tx.update(stores).set({ plan, billingInterval: interval }).where(eq(stores.id, storeId));
}
