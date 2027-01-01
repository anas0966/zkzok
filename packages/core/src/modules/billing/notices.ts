/**
 * The owner's billing notices (P5-12): the engine records each in the outbox, in the
 * transaction that made the change, so nothing is told of a change that rolled back; the
 * worker's `billing-emails` consumer then sends the email (the receipt, screen 173, or a
 * reminder) to the store's people who see its settings, in the store's language.
 * @module billing
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { desc, eq, sql } from 'drizzle-orm';
import type { BillingNotice } from '../../billing-gateway.ts';
import { recordOutboxEvent, type OutboxConsumer, type OutboxDelivery } from '../events/index.ts';
import type { Mailer } from '../mail/index.ts';
import { readStoreBillingFacts } from '../stores/index.ts';
import { listStoreAlertRecipients } from '../team/index.ts';
import { renderBillingEmail, type BillingEmail } from './emails.ts';
import {
  billingInvoiceLines,
  billingInvoices,
  billingPaymentMethods,
  storeSubscriptions,
} from './schema.ts';

/** The outbox kinds of the notices, one per notice kind. */
export const BILLING_NOTICE_KINDS = [
  'billing.paid',
  'billing.failed',
  'billing.retryFailed',
  'billing.locked',
  'billing.trialEnded',
] as const;

/** What the emails consumer needs. */
export interface BillingEmailDependencies {
  readonly database: DatabaseClient;
  readonly mailer: Mailer;
  /** The admin's origin, for the billing page's link. */
  readonly adminUrl: string;
}

/**
 * Records a notice in the outbox, in the transaction that made the change: the platform's
 * `BillingNotifier`. The transaction is an account's; the event is its store's.
 *
 * @param notice - What to tell the owner.
 * @param tx - The change's transaction.
 * @returns Resolves once recorded.
 * @see createBillingEmailConsumer - sends it.
 */
export async function recordBillingNotice(
  notice: BillingNotice,
  tx: TenantTransaction,
): Promise<void> {
  // The outbox takes events for the transaction's store only; billing's is the account's, and
  // each transaction changes one store.
  await tx.execute(sql`select set_config('app.store_id', ${notice.storeId}, true)`);
  await recordOutboxEvent(tx, notice.storeId, {
    kind: `billing.${notice.kind}`,
    payload: { invoiceId: notice.invoiceId, accountId: notice.accountId },
  });
}

/**
 * Reads what a notice's email says: the store, the invoice with its lines, the card and the
 * next bill.
 *
 * @param database - The database client.
 * @param delivery - The outbox event.
 * @param adminUrl - The admin's origin.
 * @returns The email's facts, the store's language and its account, or null for a store that
 *   is gone.
 */
async function readBillingEmail(
  database: DatabaseClient,
  delivery: OutboxDelivery,
  adminUrl: string,
): Promise<{
  readonly email: BillingEmail;
  readonly locale: 'ar' | 'en';
  readonly accountId: string;
} | null> {
  const accountId = delivery.payload['accountId'];
  if (typeof accountId !== 'string') return null;
  const account = { accountId };
  const invoiceId =
    typeof delivery.payload['invoiceId'] === 'string' ? delivery.payload['invoiceId'] : null;
  return runInTenantContext(database, { accountId: account.accountId }, async (tx) => {
    const store = await readStoreBillingFacts(tx, delivery.storeId);
    const [subscription] = await tx
      .select()
      .from(storeSubscriptions)
      .where(eq(storeSubscriptions.storeId, delivery.storeId));
    if (!store || !subscription) return null;
    const [invoice] = invoiceId
      ? await tx.select().from(billingInvoices).where(eq(billingInvoices.id, invoiceId))
      : [];
    const lines = invoice
      ? await tx
          .select()
          .from(billingInvoiceLines)
          .where(eq(billingInvoiceLines.invoiceId, invoice.id))
          .orderBy(desc(billingInvoiceLines.amountCents))
      : [];
    const [card] = await tx
      .select({ brand: billingPaymentMethods.brand, last4: billingPaymentMethods.last4 })
      .from(billingPaymentMethods)
      .where(eq(billingPaymentMethods.accountId, account.accountId))
      .orderBy(desc(billingPaymentMethods.isDefault), desc(billingPaymentMethods.createdAt))
      .limit(1);
    const kind = delivery.kind.slice('billing.'.length) as BillingNotice['kind'];
    return {
      accountId: account.accountId,
      locale: store.defaultLanguage ?? 'ar',
      email: {
        kind,
        storeName: store.name,
        billingUrl: `${adminUrl}/s/${delivery.storeId}/settings/billing`,
        planId: subscription.planId,
        card: card ?? null,
        nextBillAt: subscription.cancelAtPeriodEnd ? null : subscription.periodEnd,
        invoice: invoice
          ? {
              number: invoice.number,
              totalCents: invoice.totalCents,
              periodStart: invoice.periodStart,
              periodEnd: invoice.periodEnd,
              lines: lines.map((line) => ({
                kind: line.kind,
                details: line.details,
                amountCents: line.amountCents,
              })),
            }
          : null,
      },
    };
  });
}

/**
 * Builds the worker's `billing-emails` consumer: each notice becomes an email to the store's
 * people who see its settings. A failed send throws, so the event is tried again (those
 * already sent to may get it twice; no one misses it).
 *
 * @param deps - The database, the mailer and the admin's origin.
 * @returns The consumer.
 * @see recordBillingNotice - the notices.
 * @see renderBillingEmail - the emails.
 */
export function createBillingEmailConsumer(deps: BillingEmailDependencies): OutboxConsumer {
  return {
    name: 'billing-emails',
    kinds: BILLING_NOTICE_KINDS,
    handle: async (delivery) => {
      const found = await readBillingEmail(deps.database, delivery, deps.adminUrl);
      if (!found) return;
      const rendered = renderBillingEmail(found.email, found.locale);
      const recipients = await listStoreAlertRecipients(
        deps.database,
        delivery.storeId,
        'settings',
      );
      for (const recipient of recipients) {
        await deps.mailer.sendMail({ to: recipient.email, ...rendered });
      }
    },
  };
}
