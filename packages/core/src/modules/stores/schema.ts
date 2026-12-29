/**
 * Tables of the stores module. P1-01 anchored isolation; P1-04 adds what the setup wizard
 * collects (screens 03–05) and a platform-wide registry of taken subdomains.
 * @module stores
 */
import {
  createAccountScopedPolicies,
  createMemberReadPolicies,
  createPublicReadPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import type {
  StoreLockReason,
  BillingInterval,
  Industry,
  MarketCountry,
  SellingStage,
  StoreCurrency,
  StorefrontLanguage,
  StorePlanId,
} from './catalog.ts';

/** Where a store is in the setup wizard; `done` once a plan is chosen (screen 06). */
export const SETUP_STEPS = ['markets', 'plan', 'done'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** A store: the isolation unit for commercial data; owned by one account (ADR-0014). */
export const stores = pgTable(
  'stores',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    subdomain: text('subdomain').notNull(),
    industry: text('industry').$type<Industry>().notNull(),
    country: text('country').$type<MarketCountry>().notNull(),
    sellingStage: text('selling_stage').$type<SellingStage>().notNull(),
    setupStep: text('setup_step').$type<SetupStep>().notNull().default('markets'),
    languages: text('languages')
      .array()
      .$type<StorefrontLanguage[]>()
      .notNull()
      .default(sql`'{}'`),
    defaultLanguage: text('default_language').$type<StorefrontLanguage>(),
    currencies: text('currencies')
      .array()
      .$type<StoreCurrency[]>()
      .notNull()
      .default(sql`'{}'`),
    defaultCurrency: text('default_currency').$type<StoreCurrency>(),
    primaryMarket: text('primary_market').$type<MarketCountry>(),
    /**
     * The store's own domain its addresses lead to (P3-08a, ADR-0026), or null for its free
     * address. Written by the domains module; read for the storefront's address.
     */
    primaryHost: text('primary_host'),
    otherMarkets: text('other_markets')
      .array()
      .$type<MarketCountry[]>()
      .notNull()
      .default(sql`'{}'`),
    plan: text('plan').$type<StorePlanId>(),
    billingInterval: text('billing_interval').$type<BillingInterval>(),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    /**
     * Set by billing (P5-12) while the store is closed for its subscription: the storefront
     * shows "back soon" and checkout refuses. Nothing is deleted; paying reopens it.
     */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    /** Why it is closed: `trialEnded`, `unpaid`, `cancelled` or `paused`. */
    lockReason: text('lock_reason').$type<StoreLockReason>(),
    /** Set by the owner (screen 07): hidden from lists and switchers, settings frozen. */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** Who created it; a user of the identity module (no cross-module foreign key). */
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('stores_account_id_idx').on(table.accountId),
    // Account-owned rows (inventory, P2-07) reference (id, account_id), so none points at
    // another account's store.
    unique('stores_id_account_unique').on(table.id, table.accountId),
    uniqueIndex('stores_subdomain_unique').on(table.subdomain),
    ...createAccountScopedPolicies(table.accountId),
    // Members read the stores of their accounts in one query (P2-01); the API still decides
    // which of them a member may open.
    ...createMemberReadPolicies(table.accountId),
    // The online store reads its own row once set up and not archived (P3-03).
    ...createPublicReadPolicies(
      table.id,
      sql`${table.archivedAt} is null and ${table.setupStep} = 'done'`,
    ),
  ],
).enableRLS();

/**
 * Every subdomain in use, across all accounts. Row-level security hides other accounts'
 * stores, so uniqueness cannot be checked there; this table holds only the public address
 * (no tenant column), and its key makes two stores with one address impossible. Written in
 * the same transaction as the store.
 */
export const storeSubdomains = pgTable('store_subdomains', {
  subdomain: text('subdomain').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
