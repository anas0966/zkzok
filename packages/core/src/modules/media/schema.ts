/**
 * Tables of the media module (P2-03): files a store uploaded, owned by the store
 * (`store_id`, ADR-0014). The file itself lives in object storage at `storage_key`.
 * @module media
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { MediaType } from './rules.ts';

/** Where an upload is: waiting for the file, or checked and usable. */
export const MEDIA_STATUSES = ['pending', 'ready'] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

/** A stored image: its key, the type and size checked from the file, and its dimensions. */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** `stores/<storeId>/media/<id>`, chosen by the server. */
    storageKey: text('storage_key').notNull(),
    status: text('status').$type<MediaStatus>().notNull().default('pending'),
    /** The type as checked from the file's bytes (declared type while pending). */
    contentType: text('content_type').$type<MediaType>().notNull(),
    /** The size as stored (the declared upper bound while pending). */
    byteSize: integer('byte_size').notNull(),
    width: integer('width'),
    height: integer('height'),
    /** The name the file had, shown to the merchant only. */
    fileName: text('file_name').notNull(),
    alt: text('alt').notNull().default(''),
    /** Who uploaded it; a user of the identity module (no cross-module foreign key). */
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Product images reference (id, store_id), so none can use another store's file.
    unique('media_assets_id_store_unique').on(table.id, table.storeId),
    unique('media_assets_storage_key_unique').on(table.storageKey),
    check('media_assets_status_check', sql`${table.status} in ('pending', 'ready')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
