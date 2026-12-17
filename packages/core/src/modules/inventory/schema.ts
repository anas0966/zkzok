/**
 * Tables of the inventory module (P2-07): the account's locations and their links to stores,
 * quantities per (location, store, variant), the history of every change, and transfers.
 * Locations and quantities belong to the account (`account_id`, ADR-0014), so one warehouse
 * serves several stores while each store keeps its own quantities there. A store's
 * fulfilment settings belong to the store (`store_id`).
 * @module inventory
 */
import {
  createAccountScopedPolicies,
  createAppendOnlyPolicies,
  createPublicReadPolicies,
  createStoreScopedPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import { productVariants } from '../catalog/index.ts';
import { stores, type MarketCountry } from '../stores/index.ts';
import type {
  FulfilmentRule,
  LocationKind,
  MovementReason,
  TransferReason,
  TransferStatus,
} from './rules.ts';

/**
 * The `account_id` column naming the account a row belongs to.
 *
 * @returns The column.
 */
function createAccountColumn() {
  return uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'restrict' });
}

/**
 * A link to one of the account's stores: (store_id, account_id) must be a store of that
 * account, and the row goes with it.
 *
 * @param table - The table's name, for the constraint name.
 * @param columns - Its `store_id` and `account_id` columns.
 * @param name - What the column is (`store`, `from_store`…), for the constraint name.
 * @returns The foreign key, for the table's extra config.
 */
function createStoreReference(
  table: string,
  columns: { storeId: AnyPgColumn; accountId: AnyPgColumn },
  name = 'store',
) {
  return foreignKey({
    name: `${table}_${name}_fk`,
    columns: [columns.storeId, columns.accountId],
    foreignColumns: [stores.id, stores.accountId],
  }).onDelete('cascade');
}

/**
 * A link to one of the account's locations: (location_id, account_id) must be a location of
 * that account.
 *
 * @param table - The table's name, for the constraint name.
 * @param columns - Its `location_id` and `account_id` columns.
 * @param name - What the column is (`location`, `from_location`…), for the constraint name.
 * @returns The foreign key, for the table's extra config.
 */
function createLocationReference(
  table: string,
  columns: { locationId: AnyPgColumn; accountId: AnyPgColumn },
  name = 'location',
) {
  return foreignKey({
    name: `${table}_${name}_fk`,
    columns: [columns.locationId, columns.accountId],
    foreignColumns: [locations.id, locations.accountId],
  }).onDelete('cascade');
}

/** A place that holds stock: a warehouse, a shop, or a third party (screens 11, 44, 87). */
export const locations = pgTable(
  'locations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: createAccountColumn(),
    name: text('name').notNull(),
    kind: text('kind').$type<LocationKind>().notNull(),
    /** Several stores may use it; a private location serves one store only. */
    shared: boolean('shared').notNull().default(true),
    /** Who runs a third-party location ("ShipHub"). */
    operatorName: text('operator_name'),
    addressLine: text('address_line'),
    city: text('city'),
    country: text('country').$type<MarketCountry>().notNull(),
    phone: text('phone'),
    /** Units it can hold, if known (screen 11's capacity bar). */
    capacityUnits: integer('capacity_units'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('locations_id_account_unique').on(table.id, table.accountId),
    index('locations_account_idx').on(table.accountId),
    check('locations_kind_check', sql`${table.kind} in ('warehouse', 'retail', 'third_party')`),
    check('locations_capacity_check', sql`coalesce(${table.capacityUnits}, 1) > 0`),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** A location serving a store, with the store's settings for it (screens 44, 87). */
export const locationStores = pgTable(
  'location_stores',
  {
    accountId: createAccountColumn(),
    locationId: uuid('location_id').notNull(),
    storeId: uuid('store_id').notNull(),
    /** 1 is tried first for the store's online orders. */
    priority: integer('priority').notNull(),
    fulfilsOnline: boolean('fulfils_online').notNull().default(true),
    pickup: boolean('pickup').notNull().default(false),
    /** Off: the store keeps its quantities here but does not sell from them. */
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.locationId, table.storeId] }),
    index('location_stores_store_idx').on(table.storeId),
    createLocationReference('location_stores', table),
    createStoreReference('location_stores', table),
    check('location_stores_priority_check', sql`${table.priority} > 0`),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/**
 * A store's quantities of one variant at one location. Changed only by difference
 * (`on_hand = on_hand + delta`), so two changes at once both count.
 */
export const inventoryLevels = pgTable(
  'inventory_levels',
  {
    accountId: createAccountColumn(),
    locationId: uuid('location_id').notNull(),
    storeId: uuid('store_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    onHand: integer('on_hand').notNull().default(0),
    /** Held for orders (from phase 4; zero until then). */
    reserved: integer('reserved').notNull().default(0),
    /** On its way here in transfers. */
    incoming: integer('incoming').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.locationId, table.storeId, table.variantId] }),
    index('inventory_levels_store_variant_idx').on(table.storeId, table.variantId),
    createLocationReference('inventory_levels', table),
    createStoreReference('inventory_levels', table),
    // The variant must be the store's own (the catalog's composite key).
    foreignKey({
      name: 'inventory_levels_variant_fk',
      columns: [table.variantId, table.storeId],
      foreignColumns: [productVariants.id, productVariants.storeId],
    }).onDelete('cascade'),
    check(
      'inventory_levels_quantities_check',
      sql`${table.onHand} >= 0 and ${table.reserved} >= 0 and ${table.incoming} >= 0`,
    ),
    ...createAccountScopedPolicies(table.accountId),
    // The online store tells whether a published variant is in stock (P3-03); it shows
    // available or not, never the quantity.
    ...createPublicReadPolicies(
      table.storeId,
      sql`exists (select 1 from ${productVariants} where ${productVariants.id} = ${table.variantId})`,
    ),
  ],
).enableRLS();

/** Every change to a quantity, kept for the history; never changed or deleted. */
export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: createAccountColumn(),
    locationId: uuid('location_id').notNull(),
    storeId: uuid('store_id').notNull(),
    /** No foreign key: the history outlives a deleted variant. */
    variantId: uuid('variant_id').notNull(),
    delta: integer('delta').notNull(),
    onHandAfter: integer('on_hand_after').notNull(),
    reason: text('reason').$type<MovementReason>().notNull(),
    note: text('note'),
    transferId: uuid('transfer_id'),
    /** A user of the identity module; no foreign key across modules (ADR-0014). */
    actorUserId: uuid('actor_user_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inventory_movements_variant_idx').on(
      table.storeId,
      table.variantId,
      table.occurredAt.desc(),
    ),
    index('inventory_movements_location_idx').on(table.locationId, table.occurredAt.desc()),
    ...createAppendOnlyPolicies(table.accountId),
  ],
).enableRLS();

/**
 * Stock moving from one location to another for a store, or between two stores' shares of
 * one location (screen 88).
 */
export const inventoryTransfers = pgTable(
  'inventory_transfers',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: createAccountColumn(),
    /** Shown as T-1001; counted per account. */
    number: integer('number').notNull(),
    fromLocationId: uuid('from_location_id').notNull(),
    toLocationId: uuid('to_location_id').notNull(),
    fromStoreId: uuid('from_store_id').notNull(),
    toStoreId: uuid('to_store_id').notNull(),
    status: text('status').$type<TransferStatus>().notNull().default('draft'),
    reason: text('reason').$type<TransferReason>().notNull(),
    note: text('note'),
    carrier: text('carrier'),
    trackingNumber: text('tracking_number'),
    expectedOn: date('expected_on'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('inventory_transfers_id_account_unique').on(table.id, table.accountId),
    unique('inventory_transfers_account_number_unique').on(table.accountId, table.number),
    index('inventory_transfers_account_idx').on(table.accountId, table.createdAt.desc()),
    createLocationReference(
      'inventory_transfers',
      { locationId: table.fromLocationId, accountId: table.accountId },
      'from_location',
    ),
    createLocationReference(
      'inventory_transfers',
      { locationId: table.toLocationId, accountId: table.accountId },
      'to_location',
    ),
    createStoreReference(
      'inventory_transfers',
      { storeId: table.fromStoreId, accountId: table.accountId },
      'from_store',
    ),
    createStoreReference(
      'inventory_transfers',
      { storeId: table.toStoreId, accountId: table.accountId },
      'to_store',
    ),
    check(
      'inventory_transfers_route_check',
      sql`${table.fromLocationId} <> ${table.toLocationId} or ${table.fromStoreId} <> ${table.toStoreId}`,
    ),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/**
 * One product line of a transfer: the source store's variant, and the destination store's
 * (the same one, or the other store's variant with the same SKU).
 */
export const inventoryTransferLines = pgTable(
  'inventory_transfer_lines',
  {
    accountId: createAccountColumn(),
    transferId: uuid('transfer_id').notNull(),
    position: integer('position').notNull(),
    fromVariantId: uuid('from_variant_id').notNull(),
    toVariantId: uuid('to_variant_id').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.transferId, table.position] }),
    foreignKey({
      name: 'inventory_transfer_lines_transfer_fk',
      columns: [table.transferId, table.accountId],
      foreignColumns: [inventoryTransfers.id, inventoryTransfers.accountId],
    }).onDelete('cascade'),
    check('inventory_transfer_lines_quantity_check', sql`${table.quantity} > 0`),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** A store's inventory settings (screen 44). */
export const storeInventorySettings = pgTable(
  'store_inventory_settings',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'cascade' }),
    fulfilmentRule: text('fulfilment_rule').$type<FulfilmentRule>().notNull().default('priority'),
    /** Other stores' quantities in shared warehouses are never sold by this store. */
    protectOtherStores: boolean('protect_other_stores').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'store_inventory_settings_rule_check',
      sql`${table.fulfilmentRule} in ('priority', 'closest')`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
