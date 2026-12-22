/**
 * Tables of the domains module (P3-08a, ADR-0026): a store's own domains with their
 * verification, and a platform-wide registry that keeps each domain to one store.
 * @module domains
 */
import { createPublicReadPolicies, createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { DkimRecord } from './sender-rules.ts';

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

/** Where a sender domain stands: records or provider pending, or ready to send from. */
export const SENDER_DOMAIN_STATUSES = ['pending', 'verified'] as const;
export type SenderDomainStatus = (typeof SENDER_DOMAIN_STATUSES)[number];

/**
 * The domain a store's email is sent from (P4-02c, screen 46 "توثيق بريد المرسل"): the root of
 * its primary custom domain, with the provider's DKIM records and what the last check found.
 * One per store; replaced when the primary domain changes, removed when it is the free
 * address again.
 */
export const storeSenderDomains = pgTable(
  'store_sender_domains',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The registered domain (`urbanthreads.com`). */
    domain: text('domain').notNull(),
    /** Its id at the email identity provider. */
    providerId: text('provider_id').notNull(),
    /** The provider's DKIM records: `{ label, value }` under the domain. */
    dkimRecords: jsonb('dkim_records').$type<DkimRecord[]>().notNull(),
    spfFound: boolean('spf_found').notNull().default(false),
    dkimFound: boolean('dkim_found').notNull().default(false),
    dmarcFound: boolean('dmarc_found').notNull().default(false),
    status: text('status').$type<SenderDomainStatus>().notNull().default('pending'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    /** The worker checks it until then (7 days from setting up or "Verify now"). */
    checkUntil: timestamp('check_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();
