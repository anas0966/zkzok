/**
 * Tables of the online-store module: each store's theme settings, as a draft the merchant edits
 * and as numbered published versions the storefront shows (P3-04b), its content pages
 * (P3-06b), its navigation menus (P3-06c), and its redirects and preferences (P3-06d). Every table belongs to a store (`store_id`, ADR-0014); published versions, their
 * images, visible pages, menus, redirects and preferences are readable in the public store
 * context (P3-03); the draft, hidden pages, redirect visits and the password never are.
 * @module online-store
 */
import type { TrackerProvider } from './tracker-rules.ts';
import {
  createPublicReadPolicies,
  createPublicReadPolicy,
  createStoreScopedPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  date,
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
 * A store's navigation menu (P3-06c): its name and items by language, with links by id, and
 * where the theme shows it (the header, a footer column, or nowhere). The items are checked
 * by `parseMenuInput` when saved; shoppers read every menu, and its links to items they may
 * not see drop when it is read (`buildMenuLinks`).
 */
export const storeMenus = pgTable(
  'store_menus',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: createStoreColumn(),
    /** Its internal name, unique in the store (built from its title). */
    handle: text('handle').notNull(),
    title: jsonb('title').$type<LocalizedTexts>().notNull(),
    /** `header`, `footer` or `none` (`MENU_PLACEMENTS`). */
    placement: text('placement').notNull().default('none'),
    items: jsonb('items').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who saved last; a user of the identity module (no cross-module foreign key). */
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    uniqueIndex('store_menus_store_handle_idx').on(table.storeId, table.handle),
    ...createStoreScopedPolicies(table.storeId),
    // The storefront reads every menu; its links are filtered by what the shopper may see.
    ...createPublicReadPolicies(table.storeId, sql`true`),
  ],
).enableRLS();

/**
 * A redirect of the store (P3-06d): an old path of the store sent on to a new path or an
 * address, followed only when no page answers the old one. Written by the merchant, a CSV
 * import, or automatically when a product's address changes.
 */
export const storeRedirects = pgTable(
  'store_redirects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: createStoreColumn(),
    /** The old path, normalized (`normalizeRedirectPath`): unique in the store. */
    fromPath: text('from_path').notNull(),
    /** A path of the store or an address (`https://…`). */
    toPath: text('to_path').notNull(),
    /** `manual`, `import` or `automatic` (`REDIRECT_SOURCES`). */
    source: text('source').notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('store_redirects_store_from_idx').on(table.storeId, table.fromPath),
    index('store_redirects_store_to_idx').on(table.storeId, table.toPath),
    ...createStoreScopedPolicies(table.storeId),
    // The storefront looks redirects up for paths no page answers.
    ...createPublicReadPolicies(table.storeId, sql`true`),
  ],
).enableRLS();

/** How many times a redirect was followed each day (screen 97's "visits, 30 days"). */
export const storeRedirectHits = pgTable(
  'store_redirect_hits',
  {
    storeId: createStoreColumn(),
    redirectId: uuid('redirect_id')
      .notNull()
      .references(() => storeRedirects.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    hits: integer('hits').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.redirectId, table.day] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * The store's online store preferences (P3-06d, screen 98): the home page's title and
 * description by language, the image shared links show, whether visitors need a password and
 * the message they see, and whether a product's new address redirects its old one. No secret
 * here: the password's hash is in `store_access`, which shoppers never read.
 */
/** A tracker the store added (P3-06e): its id, and whether it runs. */
export interface StoreTracker {
  readonly provider: TrackerProvider;
  readonly trackerId: string;
  readonly enabled: boolean;
}

export const storePreferences = pgTable(
  'store_preferences',
  {
    storeId: createStoreColumn().primaryKey(),
    homeTitle: jsonb('home_title').$type<LocalizedTexts>().notNull().default({}),
    homeDescription: jsonb('home_description').$type<LocalizedTexts>().notNull().default({}),
    /** A ready image of the store (checked when saved and when read). */
    shareImageId: uuid('share_image_id'),
    passwordEnabled: boolean('password_enabled').notNull().default(false),
    passwordMessage: jsonb('password_message').$type<LocalizedTexts>().notNull().default({}),
    autoRedirect: boolean('auto_redirect').notNull().default(true),
    /** The store's trackers (P3-06e, ADR-0024): each once, with its checked id. */
    trackers: jsonb('trackers').$type<StoreTracker[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    ...createStoreScopedPolicies(table.storeId),
    ...createPublicReadPolicies(table.storeId, sql`true`),
  ],
).enableRLS();

/** The store's password, as a salted hash (scrypt); read in the store's own context only. */
export const storeAccess = pgTable(
  'store_access',
  {
    storeId: createStoreColumn().primaryKey(),
    passwordHash: text('password_hash').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/**
 * The online store's third read policy on media's table: the image its links share
 * (P3-06d). Defined here with `.link`, as the theme's.
 */
export const mediaAssetsShareRead = createPublicReadPolicy(
  mediaAssets.storeId,
  sql`${mediaAssets.status} = 'ready' and exists (select 1 from ${storePreferences} where ${storePreferences.shareImageId} = ${mediaAssets.id})`,
  'public_share_media_read',
).link(mediaAssets);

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

/**
 * The storefront's outbox (P3-07, ADR-0025): a row for each statement that changed what a
 * store's pages show, written by the triggers of migration 0040 on the tables they read. The
 * worker turns them into a new page-cache version for the store, then clears them. Only its
 * owner reads it, through `list_storefront_changes` and `clear_storefront_changes`; the
 * policy is in the migration.
 */
export const storefrontChanges = pgTable(
  'storefront_changes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    /** Whether the store's hosts changed too (P3-08a): its domains, or the store itself. */
    hosts: boolean('hosts').notNull().default(false),
  },
  (table) => [index('storefront_changes_store_idx').on(table.storeId, table.id)],
).enableRLS();
