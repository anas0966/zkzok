/**
 * Tables of the shipping module (P4-03c, screens 42 and 121): a store's shipping profile, its
 * zones (countries and regions, cash on delivery) and their rates, fixed or live from a shipping
 * app (P5-08), and the boxes it ships in. One general profile per
 * store for now (owner's decision); profiles for groups of products join in phase 7 without
 * changing these tables. Amounts are in the store currency's minor unit (ADR-0016).
 * @module shipping
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createAppEventColumns } from '../apps/index.ts';
import { stores } from '../stores/index.ts';

/** A store's shipping profile: the general one ships every product. */
export const shippingProfiles = pgTable(
  'shipping_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    isDefault: boolean('is_default').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('shipping_profiles_default_unique')
      .on(table.storeId)
      .where(sql`${table.isDefault}`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A zone of a profile: where it ships, and cash on delivery there. */
export const shippingZones = pgTable(
  'shipping_zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => shippingProfiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Country codes; a country without any of its regions in `regions` is covered whole. */
    countries: text('countries')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** ISO 3166-2 codes of some regions of the countries. */
    regions: text('regions')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Covers the platform's countries no other zone of the profile covers. */
    restOfWorld: boolean('rest_of_world').notNull().default(false),
    codEnabled: boolean('cod_enabled').notNull().default(false),
    codFee: bigint('cod_fee', { mode: 'number' }).notNull().default(0),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('shipping_zones_profile_idx').on(table.profileId, table.position),
    uniqueIndex('shipping_zones_rest_unique')
      .on(table.profileId)
      .where(sql`${table.restOfWorld}`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A rate of a zone: a delivery option with its price and conditions. */
export const shippingRates = pgTable(
  'shipping_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    zoneId: uuid('zone_id')
      .notNull()
      .references(() => shippingZones.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    minDays: integer('min_days'),
    maxDays: integer('max_days'),
    /** 0 is free shipping. */
    price: bigint('price', { mode: 'number' }).notNull(),
    minSubtotal: bigint('min_subtotal', { mode: 'number' }),
    maxSubtotal: bigint('max_subtotal', { mode: 'number' }),
    /** "Only in": regions of the zone; empty is the whole zone. */
    regions: text('regions')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** `HH:MM`, the last order time for the estimate. */
    cutoff: text('cutoff'),
    codAllowed: boolean('cod_allowed').notNull().default(true),
    /** A live rate's shipping app and service (P5-08); `null` for a fixed price. */
    carrierAppId: text('carrier_app_id'),
    carrierService: text('carrier_service'),
    /** A live rate's backup price when the carrier does not answer; `null` hides the rate. */
    carrierFallbackPrice: bigint('carrier_fallback_price', { mode: 'number' }),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    index('shipping_rates_zone_idx').on(table.zoneId, table.position),
    check(
      'shipping_rates_carrier_check',
      sql`(${table.carrierAppId} is null) = (${table.carrierService} is null)`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A box the store ships in (P5-08, screen 42): its size and own weight, to price live rates
 * and buy labels. One is the default.
 */
export const shippingPackages = pgTable(
  'shipping_packages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    lengthCm: integer('length_cm').notNull(),
    widthCm: integer('width_cm').notNull(),
    heightCm: integer('height_cm').notNull(),
    /** The empty box's weight. */
    weightGrams: integer('weight_grams').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('shipping_packages_default_unique')
      .on(table.storeId)
      .where(sql`${table.isDefault}`),
    check(
      'shipping_packages_size_check',
      sql`${table.lengthCm} > 0 and ${table.widthCm} > 0 and ${table.heightCm} > 0 and ${table.weightGrams} >= 0`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * Each event a shipping app sent a store, handled once (P5-08): its tracking updates and
 * cash remittances, by the carrier's event id.
 */
export const shippingEvents = pgTable('shipping_events', createAppEventColumns(), (table) => [
  uniqueIndex('shipping_events_event_unique').on(table.storeId, table.appId, table.eventId),
  ...createStoreScopedPolicies(table.storeId),
]).enableRLS();
