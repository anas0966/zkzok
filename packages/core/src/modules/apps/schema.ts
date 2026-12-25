/**
 * Tables of the apps module (P5-02): an app installed in a store, with its plan and the access
 * its owner approved. Removing an app deletes its row; installing again asks afresh.
 * @module apps
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { AppAccess } from './catalog.ts';

/** An app installed in a store. */
export const storeApps = pgTable(
  'store_apps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The catalog's id (`dhl`). */
    appId: text('app_id').notNull(),
    planId: text('plan_id').notNull(),
    /** What the owner approved, as shown then; the app gets no more until approved again. */
    grantedAccess: jsonb('granted_access').$type<readonly AppAccess[]>().notNull(),
    installedBy: uuid('installed_by').notNull(),
    installedAt: timestamp('installed_at', { withTimezone: true }).notNull().defaultNow(),
    /** When a wider request was last approved (screen 108). */
    accessApprovedAt: timestamp('access_approved_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('store_apps_app_unique').on(table.storeId, table.appId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
