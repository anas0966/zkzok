/**
 * The platform's tables (P5-04, ADR-0029): its staff and its audit log. Neither belongs to a
 * merchant: row-level security is on with no policy for the app role, so only the owner's
 * functions read and write them, and the audit log refuses updates and deletes.
 * @module platform
 */
import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { PlatformAction, PlatformRole } from './catalog.ts';

/** A platform staff member: a platform user with a role, apart from merchants' roles. */
export const platformStaff = pgTable('platform_staff', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  /** A user of the identity module; no foreign key across modules (ADR-0014). */
  userId: uuid('user_id').notNull().unique('platform_staff_user_unique'),
  role: text('role').$type<PlatformRole>().notNull(),
  /** Who added them; `null` for the server command. */
  addedBy: uuid('added_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set when they may no longer sign in to the platform admin. */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
}).enableRLS();

/** One action by platform staff, kept as written. */
export const platformAuditEvents = pgTable(
  'platform_audit_events',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    /** The staff member, or `null` for the server command. */
    staffUserId: uuid('staff_user_id'),
    action: text('action').$type<PlatformAction>().notNull(),
    /** What it was about: `store`, `account` or `staff`. */
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    /** The target's name when it happened, for the log (138). */
    targetLabel: text('target_label').notNull(),
    reason: text('reason'),
    details: jsonb('details').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('platform_audit_events_created_idx').on(table.createdAt)],
).enableRLS();
