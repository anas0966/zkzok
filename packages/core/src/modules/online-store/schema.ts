/**
 * Tables of the online-store module: each store's theme settings, as a draft the merchant edits
 * and as numbered published versions the storefront shows (P3-04b), and its content pages
 * (P3-06b). Every table belongs to a store (`store_id`, ADR-0014); published versions, their
 * images and visible pages are readable in the public store context (P3-03), the draft and
 * hidden pages never are.
 * @module online-store
 */
import {
  createPublicReadPolicies,
  createPublicReadPolicy,
  createStoreScopedPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { mediaAssets } from '../media/index.ts';
import { stores } from '../stores/index.ts';

/**
 * The store a row belongs to.
 *
 * @returns The column.
 */
function createStoreColumn() {
  return uuid('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'restrict' });
}

/** A store's theme settings being edited; publishing copies them into a version. */
export const themeDrafts = pgTable(
  'theme_drafts',
  {
    storeId: createStoreColumn().primaryKey(),
    /** The theme the settings are for (only `default` in phase 3). */
    theme: text('theme').notNull().default('default'),
    settings: jsonb('settings').notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who saved last; a user of the identity module (no cross-module foreign key). */
    updatedBy: uuid('updated_by'),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/** A published version of a store's theme settings: numbered 1, 2, … and never changed. */
export const themeVersions = pgTable(
  'theme_versions',
  {
    storeId: createStoreColumn(),
    version: integer('version').notNull(),
    theme: text('theme').notNull(),
    settings: jsonb('settings').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    publishedBy: uuid('published_by'),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.version] }),
    ...createStoreScopedPolicies(table.storeId),
    // The storefront reads its published versions (the newest is shown).
    ...createPublicReadPolicies(table.storeId, sql`true`),
  ],
).enableRLS();

/** The images a published version shows, so the public context may read them. */
export const themeVersionMedia = pgTable(
  'theme_version_media',
  {
    storeId: createStoreColumn(),
    version: integer('version').notNull(),
    mediaId: uuid('media_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.version, table.mediaId] }),
    index('theme_version_media_media_idx').on(table.mediaId),
    foreignKey({
      name: 'theme_version_media_version_fk',
      columns: [table.storeId, table.version],
      foreignColumns: [themeVersions.storeId, themeVersions.version],
    }).onDelete('cascade'),
    // A deleted image leaves the version without it.
    foreignKey({
      name: 'theme_version_media_media_fk',
      columns: [table.mediaId, table.storeId],
      foreignColumns: [mediaAssets.id, mediaAssets.storeId],
    }).onDelete('cascade'),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublicReadPolicies(table.storeId, sql`true`),
  ],
).enableRLS();

/** A text in each of the store's languages, as saved (`{ ar: '…', en: '…' }`). */
export type LocalizedTexts = Partial<Record<string, string>>;

/**
 * A store's content page (P3-06b): "About us", "Size guide"… Its texts are kept per language;
 * the store's own language always has a title. Shoppers see it once shown and its time (if
 * any) has come, as collections (`isCollectionVisible`).
 */
export const storePages = pgTable(
  'store_pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: createStoreColumn(),
    /** The page's address, `/pages/<handle>`, unique in the store. */
    handle: text('handle').notNull(),
    /** The layout it uses (only `page` in phase 3; contact and store locator come later). */
    template: text('template').notNull().default('page'),
    title: jsonb('title').$type<LocalizedTexts>().notNull(),
    /** Sanitized when saved (ADR-0016). */
    bodyHtml: jsonb('body_html').$type<LocalizedTexts>().notNull().default({}),
    seoTitle: jsonb('seo_title').$type<LocalizedTexts>().notNull().default({}),
    seoDescription: jsonb('seo_description').$type<LocalizedTexts>().notNull().default({}),
    published: boolean('published').notNull().default(true),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who saved last; a user of the identity module (no cross-module foreign key). */
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    uniqueIndex('store_pages_store_handle_idx').on(table.storeId, table.handle),
    index('store_pages_store_updated_idx').on(table.storeId, table.updatedAt),
    ...createStoreScopedPolicies(table.storeId),
    // The storefront reads a page once shown and its time has come (as `isCollectionVisible`).
    ...createPublicReadPolicies(
      table.storeId,
      sql`${table.published} and (${table.publishAt} is null or ${table.publishAt} <= now())`,
    ),
  ],
).enableRLS();

/**
 * The online store's second read policy on media's table: a ready image a published theme
 * version shows (the catalog's policy opens product and collection images). Defined here with
 * `.link`, so media keeps no dependency on this module.
 */
export const mediaAssetsThemeRead = createPublicReadPolicy(
  mediaAssets.storeId,
  sql`${mediaAssets.status} = 'ready' and exists (select 1 from ${themeVersionMedia} where ${themeVersionMedia.mediaId} = ${mediaAssets.id})`,
  'public_theme_media_read',
).link(mediaAssets);
