/**
 * A store's billing as its people see it (P5-12, screen 39): its plan and subscription, the
 * account's card, the next bill, and its invoices; saving a card on the gateway's page, and
 * paying what a closed or past-due store owes. Reading needs `settings: view`, changing it
 * `settings: edit`. Each change runs in the account's transaction through the engine.
 * @module billing
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import {
  ensureStoreSubscription,
  findOpenInvoice,
  readBillingPlan,
  recordWebhookCharge,
  runSubscriptionPayment,
  type BillingInvoice,
  type BillingNotifier,
  type StoreSubscription,
  type WebhookChargeResult,
} from './engine.ts';
import type { BillingGateway, GatewayCharge } from './gateway.ts';
import { BillingError, SUBSCRIBABLE_PLAN_IDS, type BillingPlan, type PlanUsage } from './rules.ts';
import { billingCharges, billingInvoices, billingPaymentMethods, billingPlans } from './schema.ts';
import { countStoreLocations } from '../inventory/index.ts';
import { countStoreStaff } from '../permissions/index.ts';

/** A saved card as the screens show it. */
export interface BillingCard {
  readonly id: string;
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number;
  readonly expYear: number;
  readonly isDefault: boolean;
}

/** A store's billing (screen 39). */
export interface StoreBilling {
  readonly subscription: StoreSubscription;
  readonly plan: BillingPlan;
  readonly card: BillingCard | null;
  /** The invoice waiting to be paid, if a charge failed or a closed store owes one. */
  readonly openInvoice: BillingInvoice | null;
  /** The store's invoices, newest first (the last 24). */
  readonly invoices: readonly BillingInvoice[];
  /** What the store uses of its plan's limits (screen 39's "6 of 15"). */
  readonly usage: PlanUsage;
  /** The open invoice's last refusal: why, and where the bank asks to confirm (3D Secure). */
  readonly lastDecline: {
    readonly declineCode: string | null;
    readonly actionUrl: string | null;
  } | null;
}

/** The columns of a card the screens read. */
const CARD_COLUMNS = {
  id: billingPaymentMethods.id,
  brand: billingPaymentMethods.brand,
  last4: billingPaymentMethods.last4,
  expMonth: billingPaymentMethods.expMonth,
  expYear: billingPaymentMethods.expYear,
  isDefault: billingPaymentMethods.isDefault,
};

/**
 * Who reads a store's billing (P5-14, the "Payouts & billing" row of screen 85): whoever sees
 * its settings or its payouts. Changing the plan or the card stays with settings: edit.
 */
export const BILLING_READ_AREAS = ['settings', 'payouts'] as const;

/**
 * Checks the person's access to a store's billing and runs work in its account's transaction,
 * with the store's subscription started if its setup is done.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read (settings or payouts), edit to change (settings).
 * @param work - What runs with the subscription.
 * @param now - The current time.
 * @returns What the work returns.
 * @throws BillingError `NOT_FOUND` (no store, or still in setup), `FORBIDDEN`, `ARCHIVED`.
 */
export async function runInBillingScope<T>(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
  work: (tx: TenantTransaction, subscription: StoreSubscription) => Promise<T>,
  now: Date,
): Promise<T> {
  const scope = await resolveStoreAreaScope(
    client,
    userId,
    storeId,
    required === 'view' ? BILLING_READ_AREAS : 'settings',
    required,
  );
  if (typeof scope === 'string') throw new BillingError(scope);
  return runInTenantContext(client, { userId, accountId: scope.context.accountId }, async (tx) => {
    const subscription = await ensureStoreSubscription(tx, storeId, now);
    if (!subscription) throw new BillingError('NOT_FOUND');
    return work(tx, subscription);
  });
}

/**
 * Reads the account's default card (or its newest).
 *
 * @param tx - The account's transaction.
 * @param accountId - The account.
 * @returns The card, or null.
 */
async function readDefaultCard(
  tx: TenantTransaction,
  accountId: string,
): Promise<BillingCard | null> {
  const [card] = await tx
    .select(CARD_COLUMNS)
    .from(billingPaymentMethods)
    .where(eq(billingPaymentMethods.accountId, accountId))
    .orderBy(desc(billingPaymentMethods.isDefault), desc(billingPaymentMethods.createdAt))
    .limit(1);
  return card ?? null;
}

/**
 * Reads a store's billing (screen 39), starting its subscription on first read.
 *
 * @param client - The database client.
 * @param userId - Who reads (needs settings or payouts: view).
 * @param storeId - The store.
 * @param now - The current time.
 * @returns The subscription, plan, card, open invoice and invoices.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStoreBilling(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  now: Date = new Date(),
): Promise<StoreBilling> {
  return runInBillingScope(
    client,
    userId,
    storeId,
    'view',
    async (tx, subscription) => {
      const [plan, card, openInvoice, invoices, staffSeats, locations] = await Promise.all([
        readBillingPlan(tx, subscription.planId),
        readDefaultCard(tx, subscription.accountId),
        findOpenInvoice(tx, storeId),
        tx
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.storeId, storeId))
          .orderBy(desc(billingInvoices.createdAt))
          .limit(24),
        countStoreStaff(tx, storeId),
        countStoreLocations(tx, storeId),
      ]);
      const [lastCharge] = openInvoice
        ? await tx
            .select({
              declineCode: billingCharges.declineCode,
              actionUrl: billingCharges.actionUrl,
            })
            .from(billingCharges)
            .where(eq(billingCharges.invoiceId, openInvoice.id))
            .orderBy(desc(billingCharges.attempt))
            .limit(1)
        : [];
      return {
        subscription,
        plan,
        card,
        openInvoice,
        invoices,
        usage: { staffSeats, locations },
        lastDecline: lastCharge ?? null,
      };
    },
    now,
  );
}

/**
 * Opens the gateway's page where the owner saves the account's card.
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param userId - Who saves it (needs settings: edit).
 * @param storeId - The store whose screen asks.
 * @param request - The person's contact, and where the page comes back.
 * @param request.email - Their email.
 * @param request.name - Their name.
 * @param request.returnUrl - The admin's address to come back to.
 * @param now - The current time.
 * @returns The page's address.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function startCardSetup(
  client: DatabaseClient,
  gateway: BillingGateway,
  userId: string,
  storeId: string,
  request: { readonly email: string; readonly name: string; readonly returnUrl: string },
  now: Date = new Date(),
): Promise<{ readonly url: string }> {
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    async (tx, subscription) => {
      const [known] = await tx
        .select({ customerRef: billingPaymentMethods.customerRef })
        .from(billingPaymentMethods)
        .where(
          and(
            eq(billingPaymentMethods.accountId, subscription.accountId),
            eq(billingPaymentMethods.gateway, gateway.id),
          ),
        )
        .limit(1);
      const { url } = await gateway.startCardSetup({
        accountId: subscription.accountId,
        email: request.email,
        name: request.name,
        customerRef: known?.customerRef ?? null,
        returnUrl: request.returnUrl,
      });
      return { url };
    },
    now,
  );
}

/**
 * Saves the card a finished setup returned as the account's default, then pays what the store
 * owes with it, if anything (a closed store opens).
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param userId - Who saves it (needs settings: edit).
 * @param storeId - The store whose screen asks.
 * @param setupRef - The setup's reference, from the gateway's return.
 * @param notify - Where the owner is told of a charge.
 * @param now - The current time.
 * @returns The card, and what paying did (null when nothing was owed).
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`setupRef`: not
 *   this account's, or not finished).
 * @see runSubscriptionPayment - paying what is owed.
 */
export async function saveCardFromSetup(
  client: DatabaseClient,
  gateway: BillingGateway,
  userId: string,
  storeId: string,
  setupRef: string,
  notify: BillingNotifier,
  now: Date = new Date(),
): Promise<{ readonly card: BillingCard; readonly charge: GatewayCharge | null }> {
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    async (tx, subscription) => {
      const saved = await gateway.readCardSetup(setupRef.slice(0, 2000), subscription.accountId);
      if (!saved) throw new BillingError('VALIDATION', 'setupRef');
      await tx
        .update(billingPaymentMethods)
        .set({ isDefault: false })
        .where(eq(billingPaymentMethods.accountId, subscription.accountId));
      const [card] = await tx
        .insert(billingPaymentMethods)
        .values({
          accountId: subscription.accountId,
          gateway: gateway.id,
          ...saved,
          isDefault: true,
        })
        .onConflictDoUpdate({
          target: [billingPaymentMethods.gateway, billingPaymentMethods.methodRef],
          set: { isDefault: true },
        })
        .returning(CARD_COLUMNS);
      if (!card) throw new Error('Card was not saved.');
      const charge = await runSubscriptionPayment(tx, gateway, storeId, now, notify);
      return { card, charge };
    },
    now,
  );
}

/**
 * Pays what a closed or past-due store owes, now, with the account's card ("Retry").
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param userId - Who pays (needs settings: edit).
 * @param storeId - The store.
 * @param notify - Where the owner is told.
 * @param now - The current time.
 * @returns What the charge did.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `NO_PAYMENT_METHOD`, `NOT_ALLOWED` (nothing owed).
 */
export async function retryStorePayment(
  client: DatabaseClient,
  gateway: BillingGateway,
  userId: string,
  storeId: string,
  notify: BillingNotifier,
  now: Date = new Date(),
): Promise<GatewayCharge> {
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    async (tx, subscription) => {
      if (!(await readDefaultCard(tx, subscription.accountId))) {
        throw new BillingError('NO_PAYMENT_METHOD');
      }
      const charge = await runSubscriptionPayment(tx, gateway, storeId, now, notify);
      if (!charge) throw new BillingError('NOT_ALLOWED');
      return charge;
    },
    now,
  );
}

/**
 * Lists the plans a store may subscribe to, as published (screens 05 and 92).
 *
 * @param client - The database client (plans are public).
 * @returns The plans, cheapest first.
 */
export async function listBillingPlans(client: DatabaseClient): Promise<BillingPlan[]> {
  const rows = await client.db
    .select({
      id: billingPlans.id,
      monthlyCents: billingPlans.monthlyCents,
      yearlyCents: billingPlans.yearlyCents,
      trialDays: billingPlans.trialDays,
      staffSeats: billingPlans.staffSeats,
      locations: billingPlans.locations,
    })
    .from(billingPlans)
    .orderBy(asc(billingPlans.monthlyCents));
  return rows.filter((plan) => (SUBSCRIBABLE_PLAN_IDS as readonly string[]).includes(plan.id));
}

/**
 * Settles a charge that waited for the bank from the gateway's webhook (P5-12 part 1b): the
 * gateway checks the webhook and reads the charge back; the charge's account is found by its
 * reference (the owner's function), then updated in that account's context.
 *
 * @param client - The database client.
 * @param gateway - The gateway the webhook came to.
 * @param headers - The webhook's headers.
 * @param body - Its raw body.
 * @param notify - Where the owner is told.
 * @param now - The current time (tests pass one).
 * @returns `ignored` for a webhook that does not hold or is about something else, else what
 *   it changed.
 * @see recordWebhookCharge - the change.
 */
export async function syncBillingWebhook(
  client: DatabaseClient,
  gateway: BillingGateway,
  headers: Headers,
  body: string,
  notify: BillingNotifier,
  now: Date = new Date(),
): Promise<WebhookChargeResult | 'ignored'> {
  const read = await gateway.readWebhookCharge(headers, body);
  if (!read) return 'ignored';
  const [owner] = await client.db.execute<{ account_id: string; store_id: string }>(
    sql`select account_id, store_id from find_billing_charge(${gateway.id}, ${read.ref})`,
  );
  if (!owner) return 'unknown';
  return runInTenantContext(client, { accountId: owner.account_id }, (tx) =>
    recordWebhookCharge(tx, owner.store_id, gateway.id, read.charge, now, notify),
  );
}
