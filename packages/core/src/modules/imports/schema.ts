/**
 * Tables of the imports module (P2-10): a store's product imports, owned by the store
 * (`store_id`, ADR-0014). The file lives in object storage at `storage_key`; the row keeps
 * what was read from it, the mapping and options chosen, the preview, the problems, and the
 * background job that runs it (P2-09).
 * @module imports
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type {
  ImportField,
  ImportFileType,
  ImportIssue,
  ImportSource,
  ImportStatus,
} from './rules.ts';

/** A column as read at analysis: its header and its first values. */
export interface ImportColumn {
  readonly name: string;
  readonly samples: string[];
}

/** What the person chose besides the mapping. */
export interface ImportOptions {
  /** Products whose SKU is already in the store get the file's prices and stock. */
  readonly updateExisting: boolean;
  /** Every product is created as a draft. */
  readonly asDraft: boolean;
  /** Where the file's quantities go (one of the store's locations), or none. */
  readonly locationId: string | null;
}

/** What the preview counted. */
export interface ImportCounts {
  readonly create: number;
  readonly update: number;
  /** Rows skipped (a skipped product counts each of its rows). */
  readonly skip: number;
  readonly products: number;
  readonly variants: number;
  readonly images: number;
}

/** A product import: its file, what was read and chosen, its outcome, and its job. */
export const productImports = pgTable(
  'product_imports',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    status: text('status').$type<ImportStatus>().notNull().default('uploaded'),
    fileName: text('file_name').notNull(),
    fileType: text('file_type').$type<ImportFileType>().notNull(),
    /** `stores/<storeId>/imports/<id>`, chosen by the server. */
    storageKey: text('storage_key').notNull(),
    /** The declared size until analyzed, then the stored size. */
    byteSize: integer('byte_size').notNull(),
    source: text('source').$type<ImportSource>(),
    rowCount: integer('row_count'),
    /** Each column's header and first values, in file order. */
    columns: jsonb('columns').$type<ImportColumn[]>(),
    /** One field per column (`null`: not imported). */
    mapping: jsonb('mapping').$type<(ImportField | null)[]>(),
    options: jsonb('options').$type<ImportOptions>(),
    counts: jsonb('counts').$type<ImportCounts>(),
    /** The first problems (up to the limit), by row. */
    issues: jsonb('issues')
      .$type<ImportIssue[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    issueCount: integer('issue_count').notNull().default(0),
    /** Products of the plan already imported, by index (a retried batch skips them). */
    doneProducts: jsonb('done_products')
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The background job running it (jobs module; no cross-module foreign key). */
    jobId: uuid('job_id'),
    /** Who uploaded it; a user of the identity module. */
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'product_imports_status_check',
      sql`${table.status} in ('uploaded', 'analyzed', 'previewed', 'importing', 'finished')`,
    ),
    check('product_imports_file_type_check', sql`${table.fileType} in ('csv', 'xlsx')`),
    check('product_imports_size_check', sql`${table.byteSize} > 0`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
