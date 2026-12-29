/**
 * The billing module's tables (P5-12, ADR-0035): the platform's plans (read by anyone, written
 * only through the platform's functions), and each account's cards, each store's subscription,
 * its invoices with their lines, and every charge tried. A merchant's rows are the account's
 * (`app.account_id`); the worker reaches them across accounts only through the owner's
 * functions (migration 0098).
 * @module billing
 */
import { createAccountScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import { stores } from '../stores/index.ts';
import type { BillingPeriod, BillingPlanId, SubscriptionStatus } from './rules.ts';

/**
 * The account a row belongs to.
 *
 * @returns The column.
 */
function createAccountColumn() {
  return uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'restrict' });
}

/** A plan's published prices and limits, and the draft the platform edits (screen 130). */
export const billingPlans = pgTable(
  'billing_plans',
  {
    id: text('id').$type<BillingPlanId>().primaryKey(),
    monthlyCents: integer('monthly_cents').notNull(),
    yearlyCents: integer('yearly_cents').notNull(),
    trialDays: integer('trial_days').notNull(),
    /** Staff with access to a store; `null` is unlimited. */
    staffSeats: integer('staff_seats'),
    /** Locations linked to a store; `null` is unlimited. */
    locations: integer('locations'),
    /** The platform's unpublished edit of the fields above, or null. */
    draft: jsonb('draft').$type<Record<string, number | null>>(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Prices are public (the plan screens read them); writes go through the owner's functions.
  () => [pgPolicy('billing_plans_read', { for: 'select', using: sql`true` })],
).enableRLS();

/** A card saved at the gateway for an account; only its brand, last digits and expiry here. */
export const billingPaymentMethods = pgTable(
  'billing_payment_methods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: createAccountColumn(),
    /** The gateway that holds it (`simulator`, `stripe`). */
    gateway: text('gateway').notNull(),
    /** The account as the gateway knows it (Stripe: a customer). */
    customerRef: text('customer_ref').notNull(),
    /** The card as the gateway knows it (Stripe: a payment method). */
    methodRef: text('method_ref').notNull(),
    brand: text('brand').notNull(),
    last4: text('last4').notNull(),
    expMonth: integer('exp_month').notNull(),
    expYear: integer('exp_year').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('billing_payment_methods_ref_idx').on(table.gateway, table.methodRef),
    index('billing_payment_methods_account_idx').on(table.accountId),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** A store's subscription: its plan, its price, its current period and where it stands. */
export const storeSubscriptions = pgTable(
  'store_subscriptions',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'restrict' }),
    accountId: createAccountColumn(),
    planId: text('plan_id').$type<BillingPlanId>().notNull(),
    period: text('period').$type<BillingPeriod>().notNull(),
    status: text('status').$type<SubscriptionStatus>().notNull(),
    /** The price of one period, kept for the store (screen 130's 12 months). */
    priceCents: integer('price_cents').notNull(),
    priceLockedUntil: timestamp('price_locked_until', { withTimezone: true }).notNull(),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    /** The period paid for (or, in trial, null). */
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    /** Cancelled: the store stays open until the period ends. */
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    /** Pause: from the period's end the store pays the pause plan, closed. */
    pauseAtPeriodEnd: boolean('pause_at_period_end').notNull().default(false),
    /** What a downgrade left unused, taken off the next invoices (screen 92). */
    creditCents: integer('credit_cents').notNull().default(0),
    /** The card to charge; the account's default when null. */
    paymentMethodId: uuid('payment_method_id').references(() => billingPaymentMethods.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('store_subscriptions_account_idx').on(table.accountId),
    index('store_subscriptions_due_idx').on(table.status, table.periodEnd, table.trialEndsAt),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** An invoice of one store's subscription (screen 39's list, email 173). */
export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `INV-2026-011`, unique on the platform (`formatInvoiceNumber`). */
    number: text('number').notNull(),
    accountId: createAccountColumn(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** `open` (to be paid), `paid`, or `void` (replaced or written off). */
    status: text('status').$type<'open' | 'paid' | 'void'>().notNull(),
    currency: text('currency').notNull().default('USD'),
    totalCents: integer('total_cents').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    /** When its first charge failed: the dunning schedule counts from here. */
    failedAt: timestamp('failed_at', { withTimezone: true }),
    /** How many steps of the dunning schedule were taken. */
    dunningSteps: integer('dunning_steps').notNull().default(0),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('billing_invoices_number_idx').on(table.number),
    index('billing_invoices_store_idx').on(table.storeId, table.createdAt),
    index('billing_invoices_account_idx').on(table.accountId, table.createdAt),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** One line of an invoice: the plan, an app, or a plan change's credit or charge. */
export const billingInvoiceLines = pgTable(
  'billing_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => billingInvoices.id, { onDelete: 'cascade' }),
    accountId: createAccountColumn(),
    kind: text('kind').$type<'plan' | 'app' | 'proration' | 'credit'>().notNull(),
    /** What the line is: the plan and period, or the app (for the screens' own words). */
    details: jsonb('details').$type<Record<string, string>>().notNull().default({}),
    amountCents: integer('amount_cents').notNull(),
  },
  (table) => [
    index('billing_invoice_lines_invoice_idx').on(table.invoiceId),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** Each attempt to charge an invoice, under its own idempotency key. */
export const billingCharges = pgTable(
  'billing_charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => billingInvoices.id, { onDelete: 'cascade' }),
    accountId: createAccountColumn(),
    attempt: integer('attempt').notNull(),
    /** `invoice:<id>:<attempt>`: the gateway charges once per key. */
    idempotencyKey: text('idempotency_key').notNull(),
    gateway: text('gateway').notNull(),
    /** The charge as the gateway knows it, once it answered. */
    gatewayRef: text('gateway_ref'),
    status: text('status').$type<'pending' | 'succeeded' | 'failed' | 'requiresAction'>().notNull(),
    /** Why the bank refused (`insufficient_funds`, `expired_card`…). */
    declineCode: text('decline_code'),
    /** Where the owner confirms with their bank (3D Secure), while it waits. */
    actionUrl: text('action_url'),
    amountCents: integer('amount_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('billing_charges_key_idx').on(table.idempotencyKey),
    index('billing_charges_invoice_idx').on(table.invoiceId),
    // The billing webhook finds a charge by the gateway's reference.
    index('billing_charges_ref_idx').on(table.gateway, table.gatewayRef),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();
