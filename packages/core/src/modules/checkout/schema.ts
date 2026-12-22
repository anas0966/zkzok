/**
 * Tables of the checkout module's settings (P4-03b, P4-03d): a store's built-in payment methods
 * (screen 40), how its shoppers check out (screen 41), and its taxes (screen 43). One row each per store, written on
 * the first save; until then, the defaults below.
 * @module checkout
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { boolean, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { ContactMethod, CustomerAccountMode, FieldRequirement } from './rules.ts';

/** Cash on delivery and bank transfer: what the store takes and where transfers go. */
export const storePaymentSettings = pgTable(
  'store_payment_settings',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'restrict' }),
    codEnabled: boolean('cod_enabled').notNull().default(false),
    bankTransferEnabled: boolean('bank_transfer_enabled').notNull().default(false),
    bankName: text('bank_name'),
    accountHolder: text('account_holder'),
    /** Sealed by the field cipher for `<store>:bank-transfer-iban`; never read back whole. */
    ibanSealed: text('iban_sealed'),
    /** The IBAN's last four characters, for the masked display. */
    ibanLast4: text('iban_last4'),
    cliqAlias: text('cliq_alias'),
    bankTransferCancelDays: integer('bank_transfer_cancel_days').notNull().default(3),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who saved last; a user of the identity module (no cross-module foreign key). */
    updatedBy: uuid('updated_by'),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/** How shoppers check out: accounts, contact, address fields, notes, COD confirmation. */
export const storeCheckoutSettings = pgTable(
  'store_checkout_settings',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'restrict' }),
    customerAccounts: text('customer_accounts')
      .$type<CustomerAccountMode>()
      .notNull()
      .default('optional'),
    contactMethod: text('contact_method').$type<ContactMethod>().notNull().default('phoneOrEmail'),
    companyField: text('company_field').$type<FieldRequirement>().notNull().default('hidden'),
    postalCodeField: text('postal_code_field')
      .$type<FieldRequirement>()
      .notNull()
      .default('optional'),
    orderNotes: boolean('order_notes').notNull().default(true),
    codConfirmation: boolean('cod_confirmation').notNull().default(true),
    codConfirmationHours: integer('cod_confirmation_hours').notNull().default(24),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/** A tax the store collects in a country (screen 43): its name, rate and registration. */
export const storeTaxRegions = pgTable(
  'store_tax_regions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    country: text('country').notNull(),
    taxName: text('tax_name').notNull(),
    /** 1600 is 16%. */
    rateBasisPoints: integer('rate_basis_points').notNull(),
    /** The store's tax registration there; it collects only with one. */
    registrationNumber: text('registration_number'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('store_tax_regions_country_unique').on(table.storeId, table.country),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** How the store's taxes are calculated (screen 43's "Calculation"). */
export const storeTaxSettings = pgTable(
  'store_tax_settings',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'restrict' }),
    pricesIncludeTax: boolean('prices_include_tax').notNull().default(true),
    chargeTaxOnShipping: boolean('charge_tax_on_shipping').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();
