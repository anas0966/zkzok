/**
 * Tables of the domains module (P3-08a, ADR-0026): a store's own domains with their
 * verification, and a platform-wide registry that keeps each domain to one store.
 * @module domains
 */
import { createPublicReadPolicies, createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';

/** Where a domain stands: connecting (records or certificate pending), or serving the store. */
export const DOMAIN_STATUSES = ['pending', 'active'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

/** Where a domain's certificate stands at the SSL provider. */
export const SSL_STATUSES = ['none', 'pending', 'active', 'failed'] as const;
export type SslStatus = (typeof SSL_STATUSES)[number];

/** A store's own domain: its proof of ownership, its routing, and its certificate. */
export const storeDomains = pgTable(
  'store_domains',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** Lower case, punycode, no trailing dot (`normalizeDomainHost`). */
    hostname: text('hostname').notNull(),
    /** The random value of the ownership TXT record. */
    verificationToken: text('verification_token').notNull(),
    ownershipVerified: boolean('ownership_verified').notNull().default(false),
    routingVerified: boolean('routing_verified').notNull().default(false),
    sslStatus: text('ssl_status').$type<SslStatus>().notNull().default('none'),
    /** The domain's id at the SSL provider, once registered. */
    providerId: text('provider_id'),
    status: text('status').$type<DomainStatus>().notNull().default('pending'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    /** The worker checks a pending domain until then (7 days from adding or "Verify now"). */
    checkUntil: timestamp('check_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who added it; a user of the identity module (no cross-module foreign key). */
    createdBy: uuid('created_by'),
  },
  (table) => [
    index('store_domains_store_idx').on(table.storeId),
    ...createStoreScopedPolicies(table.storeId),
    // The storefront's hosts: only domains that serve the store.
    ...createPublicReadPolicies(table.storeId, sql`${table.status} = 'active'`),
  ],
).enableRLS();

/**
 * Every domain a store has, across all accounts: row-level security hides other stores'
 * domains, so this table, with the domain alone and no tenant column, keeps a domain to one
 * store (as `store_subdomains` does for free addresses). Written with the domain.
 */
export const domainHostnames = pgTable('domain_hostnames', {
  hostname: text('hostname').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
