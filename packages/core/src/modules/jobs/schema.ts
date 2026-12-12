/**
 * Tables of the jobs module (P2-09, ADR-0019): a store's background jobs, owned by the store
 * (`store_id`, ADR-0014), with their progress and outcome. Temporal runs them; this table is
 * what the admin reads.
 * @module jobs
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { JobKind, JobStatus } from './rules.ts';

/** A background job: its kind, status, progress, outcome, and the workflow running it. */
export const backgroundJobs = pgTable(
  'background_jobs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<JobKind>().notNull(),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    /** Items handled so far. */
    progressDone: integer('progress_done').notNull().default(0),
    /** Items to handle, when known. */
    progressTotal: integer('progress_total'),
    /** Counts the job reports when it succeeds, e.g. `{ "deleted": 3 }`. */
    result: jsonb('result').$type<Record<string, number>>(),
    /** Why it failed (`unavailable` when the worker could not be reached). */
    error: text('error'),
    /** The Temporal workflow, once started. */
    workflowId: text('workflow_id'),
    /** Who started it; a user of the identity module (no cross-module foreign key). */
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('background_jobs_store_created_idx').on(table.storeId, table.createdAt),
    check(
      'background_jobs_status_check',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check('background_jobs_kind_check', sql`${table.kind} in ('media_cleanup', 'product_import')`),
    check(
      'background_jobs_progress_check',
      sql`${table.progressDone} >= 0 and coalesce(${table.progressTotal}, 0) >= 0`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
