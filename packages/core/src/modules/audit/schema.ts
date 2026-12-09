/**
 * The audit log (P1-07): one row per sensitive action, written in the same transaction as
 * the action, never changed or deleted (append-only policies, and UPDATE/DELETE revoked
 * from the app role in migration 0012).
 * @module audit
 */
import { createAppendOnlyPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import type { AuditAction, AuditActorType, AuditCategory, AuditSource } from './catalog.ts';

/** Values an event keeps to describe itself (names, addresses, plan…); never secrets. */
export type AuditDetails = Readonly<Record<string, unknown>>;

/** One recorded action. */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** The stores it concerns; empty for account-wide actions (seen by owners only). */
    storeIds: uuid('store_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    actorType: text('actor_type').$type<AuditActorType>().notNull(),
    /** A user of the identity module; no foreign key across modules (ADR-0014). */
    actorUserId: uuid('actor_user_id'),
    /** The actor's name when it happened, so the log stays right after a rename. */
    actorName: text('actor_name').notNull(),
    action: text('action').$type<AuditAction>().notNull(),
    category: text('category').$type<AuditCategory>().notNull(),
    details: jsonb('details').$type<AuditDetails>().notNull().default({}),
    source: text('source').$type<AuditSource>().notNull(),
    /** The client's address with its last part hidden (`94.249.x.x`). */
    ipMasked: text('ip_masked'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_events_account_time_idx').on(
      table.accountId,
      table.occurredAt.desc(),
      table.id.desc(),
    ),
    index('audit_events_store_ids_idx').using('gin', table.storeIds),
    ...createAppendOnlyPolicies(table.accountId),
  ],
).enableRLS();
