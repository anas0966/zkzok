/**
 * The payments module's services (P5-05, ADR-0030): whether a store takes cards, starting an
 * order's card payment with its app's provider, the provider's signed webhooks making the
 * order paid (from the provider's state, never the browser's), and refunds sent to the
 * provider. Its consumer sends the refunds the orders ask for.
 * @module payments
 */
import type { PaymentEntry, PaymentProvider, ProviderPayment } from '@zkzok/app-sdk/payments';
import {
  runInPublicStoreContext,
  runInTenantContext,
  runInTransaction,
  type DatabaseClient,
  type TenantTransaction,
} from '@zkzok/db';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { listApprovedStoreAppIds, recordAppConnectionEvent } from '../apps/index.ts';
import { recordAuditEvent, SYSTEM_AUDIT_ACTOR } from '../audit/index.ts';
import { PermanentDeliveryError, recordOutboxEvent, type OutboxConsumer } from '../events/index.ts';
import {
  applyCardPaymentToOrder,
  readCardOrderForPayment,
  recordCardPaymentFailure,
  applyOrderRefundResult,
  requireOrdersAccess,
} from '../orders/index.ts';
import { readPublicStoreAccount } from '../stores/index.ts';
import { isStoreVerified } from '../verification/index.ts';
import {
  PAYMENT_CONSUMER_KINDS,
  type PaymentAttemptStatus,
  type PaymentDependencies,
  type ResolvedPaymentApp,
} from './catalog.ts';
import { isPaymentAppCurrency, resolveStorePaymentApp } from './connections.ts';
import { PaymentError } from './errors.ts';
import { paymentAttempts, paymentEvents, paymentRefunds } from './schema.ts';

/** An order's card payment as the checkout page shows it. */
export interface OrderPaymentState {
  /** The latest attempt's state, or `null` before any. */
  readonly status: PaymentAttemptStatus | null;
  readonly failureCode: string | null;
  /** Whether the order is paid (only the provider's webhook makes it so). */
  readonly paid: boolean;
  /** Whether the order still waits for a card payment. */
  readonly awaiting: boolean;
}

type AttemptRow = typeof paymentAttempts.$inferSelect;

/** A card order's payment attempt, as the admin's order page lists it (P5-05). */
export interface OrderPaymentAttempt {
  readonly attempt: number;
  readonly appId: string;
  readonly status: PaymentAttemptStatus;
  /** The provider's reason for the last card that did not go through, if any. */
  readonly failureCode: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The provider's states, as an attempt keeps them. */
const ATTEMPT_STATUS: Readonly<Record<ProviderPayment['status'], PaymentAttemptStatus>> = {
  requiresPaymentMethod: 'pending',
  requiresAction: 'requiresAction',
  // Approved, not yet taken (a capture that did not go through): still in hand.
  requiresCapture: 'requiresAction',
  succeeded: 'succeeded',
  failed: 'failed',
  canceled: 'canceled',
};

/**
 * Picks the payment app that takes a store's cards: the first installed, approved app of the
 * payments category connected with working keys (P5-06) and charging in the store's currency,
 * in a verified store.
 *
 * @param deps - The database, connectors and cipher.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param currency - The currency to charge in (the store's, or the order's).
 * @returns The app's id and provider, or `null` when the store takes no cards.
 */
async function selectCardPaymentApp(
  deps: PaymentDependencies,
  tx: TenantTransaction,
  storeId: string,
  currency: string,
): Promise<{ readonly appId: string; readonly app: ResolvedPaymentApp } | null> {
  if (!(await isStoreVerified(tx))) return null;
  for (const appId of await listApprovedStoreAppIds(tx, 'payments')) {
    if (!isPaymentAppCurrency(deps, appId, currency)) continue;
    const app = await resolveStorePaymentApp(deps, tx, storeId, appId);
    if (app) return { appId, app };
  }
  return null;
}

/**
 * Tells whether a store takes cards now: verified, with a payment app connected with working
 * keys that charges in the store's currency (the checkout's `isCardPaymentReady`).
 *
 * @param deps - The database and the providers.
 * @param storeId - The store.
 * @returns True when the card option shows.
 * @see startOrderPayment - paying.
 */
export async function isStoreTakingCards(
  deps: PaymentDependencies,
  storeId: string,
): Promise<boolean> {
  if (!z.uuid().safeParse(storeId).success) return false;
  const store = await runInPublicStoreContext(deps.database, storeId, readPublicStoreAccount);
  if (!store) return false;
  return runInTenantContext(deps.database, { storeId }, async (tx) =>
    Boolean(await selectCardPaymentApp(deps, tx, storeId, store.defaultCurrency)),
  );
}

/**
 * Starts (or resumes) a card order's payment: the amount comes from the saved order; an
 * attempt still open is resumed with its key, a failed one is followed by a new attempt.
 *
 * @param deps - The database and the providers.
 * @param storeId - The store.
 * @param orderId - The order (paid by card, waiting for its payment).
 * @param returnUrl - Where the provider sends the shopper back.
 * @param canRunFields - Whether the page runs the provider's fields (JavaScript); its page otherwise.
 * @returns How the shopper gives their card.
 * @throws PaymentError `NOT_FOUND`, `INVALID_STATE` (not waiting for a card payment),
 *   `UNAVAILABLE` (the store takes no cards now).
 * @see handlePaymentWebhook - the result.
 */
export async function startOrderPayment(
  deps: PaymentDependencies,
  storeId: string,
  orderId: string,
  returnUrl: string,
  canRunFields: boolean,
): Promise<PaymentEntry> {
  if (!z.uuid().safeParse(storeId).success || !z.uuid().safeParse(orderId).success) {
    throw new PaymentError('NOT_FOUND');
  }
  const { attempt, app, order } = await runInTenantContext(
    deps.database,
    { storeId },
    async (tx) => {
      const order = await readCardOrderForPayment(tx, orderId).catch(() => null);
      if (!order) throw new PaymentError('NOT_FOUND');
      if (order.status !== 'awaiting_payment' || order.paymentStatus !== 'pending') {
        throw new PaymentError('INVALID_STATE');
      }
      const [latest] = await tx
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.orderId, orderId))
        .orderBy(desc(paymentAttempts.attempt))
        .limit(1);
      if (latest && (latest.status === 'pending' || latest.status === 'requiresAction')) {
        const resumed = await resolveStorePaymentApp(deps, tx, storeId, latest.appId);
        if (!resumed) throw new PaymentError('UNAVAILABLE');
        return { attempt: latest, app: resumed, order };
      }
      if (latest?.status === 'succeeded') throw new PaymentError('INVALID_STATE');
      const chosen = await selectCardPaymentApp(deps, tx, storeId, order.currency);
      if (!chosen) throw new PaymentError('UNAVAILABLE');
      const number = (latest?.attempt ?? 0) + 1;
      const [created] = await tx
        .insert(paymentAttempts)
        .values({
          storeId,
          orderId,
          attempt: number,
          appId: chosen.appId,
          idempotencyKey: `${orderId}:${String(number)}`,
          amount: order.total,
          currency: order.currency,
        })
        .returning();
      if (!created) throw new Error('The payment attempt was not saved.');
      return { attempt: created, app: chosen.app, order };
    },
  );
  const started = await app.provider.createPayment({
    amount: attempt.amount,
    currency: attempt.currency,
    metadata: { storeId, orderId, paymentId: attempt.id },
    returnUrl,
    entry: canRunFields ? app.entry : 'redirect',
    idempotencyKey: attempt.idempotencyKey,
    orderNumber: order.number,
    customer: order.customer,
  });
  if (started.payment.amount !== attempt.amount) throw new PaymentError('INVALID_STATE');
  await runInTenantContext(deps.database, { storeId }, (tx) =>
    tx
      .update(paymentAttempts)
      .set({ providerRef: started.payment.id, updatedAt: new Date() })
      .where(eq(paymentAttempts.id, attempt.id)),
  );
  return started.entry;
}

/**
 * Reads an order's card payment for the checkout page: what the server knows, never what
 * the browser says.
 *
 * @param database - The database client.
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The payment's state.
 * @throws PaymentError `NOT_FOUND`.
 */
export async function readOrderPaymentState(
  database: DatabaseClient,
  storeId: string,
  orderId: string,
): Promise<OrderPaymentState> {
  if (!z.uuid().safeParse(storeId).success || !z.uuid().safeParse(orderId).success) {
    throw new PaymentError('NOT_FOUND');
  }
  return runInTenantContext(database, { storeId }, async (tx) => {
    const order = await readCardOrderForPayment(tx, orderId).catch(() => null);
    if (!order) throw new PaymentError('NOT_FOUND');
    const [latest] = await tx
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.orderId, orderId))
      .orderBy(desc(paymentAttempts.attempt))
      .limit(1);
    return {
      status: latest?.status ?? null,
      failureCode: latest?.failureCode ?? null,
      paid: order.paymentStatus !== 'pending',
      awaiting: order.status === 'awaiting_payment',
    };
  });
}

/**
 * Lists a card order's payment attempts for the admin's order page, oldest first; a member
 * who sees the store's orders sees them.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns Its attempts (none for an order not paid by card).
 * @throws OrderError `FORBIDDEN` without orders: view.
 * @see findStoreOrder - the order itself.
 */
export async function listOrderPaymentAttempts(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  orderId: string,
): Promise<OrderPaymentAttempt[]> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  if (!z.uuid().safeParse(orderId).success) return [];
  const rows = await runInTenantContext(client, context, (tx) =>
    tx
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.orderId, orderId))
      .orderBy(asc(paymentAttempts.attempt)),
  );
  return rows.map((row) => ({
    attempt: row.attempt,
    appId: row.appId,
    status: row.status,
    failureCode: row.failureCode,
    amount: row.amount,
    currency: row.currency,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/**
 * Applies the provider's state of an attempt to it and to its order: a success makes the
 * order paid (or, after the order ended, asks for the money back); a declined card or a
 * failed bank check is recorded, and the attempt takes another card.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param attempt - The attempt.
 * @param payment - The provider's payment.
 * @returns Resolves once applied.
 */
async function applyProviderPayment(
  tx: TenantTransaction,
  storeId: string,
  attempt: AttemptRow,
  payment: ProviderPayment,
): Promise<void> {
  const status = ATTEMPT_STATUS[payment.status];
  if (status === attempt.status && payment.failureCode === attempt.failureCode) return;
  await tx
    .update(paymentAttempts)
    .set({ status, failureCode: payment.failureCode, updatedAt: new Date() })
    .where(eq(paymentAttempts.id, attempt.id));
  // A declined card or a failed bank check: the attempt waits for another card, its reason kept.
  if (status !== 'succeeded') {
    if (payment.failureCode && payment.failureCode !== attempt.failureCode) {
      await recordCardPaymentFailure(tx, storeId, attempt.orderId, payment.failureCode);
    }
    return;
  }
  const outcome = await applyCardPaymentToOrder(tx, storeId, attempt.orderId, {
    amount: payment.amount,
    currency: payment.currency,
  });
  // Money for an order that no longer waits (cancelled after its time) goes back on its own.
  if (outcome === 'notAwaiting' || outcome === 'amountMismatch') {
    await recordOutboxEvent(tx, storeId, {
      kind: 'payment.refundDue',
      payload: { attemptId: attempt.id, amount: payment.amount, reason: outcome },
    });
  }
}

/**
 * Reads a payment's settled state from the provider: an approved payment that waits to be
 * taken (PayPal) is captured first, once per attempt.
 *
 * @param provider - The store's provider.
 * @param attempt - The attempt.
 * @param paymentRef - The provider's reference.
 * @returns The payment as the provider now has it.
 */
async function readSettledProviderPayment(
  provider: PaymentProvider,
  attempt: Pick<AttemptRow, 'id'>,
  paymentRef: string,
): Promise<ProviderPayment> {
  const payment = await provider.retrievePayment(paymentRef);
  if (payment.status !== 'requiresCapture') return payment;
  return provider.capturePayment(paymentRef, `capture:${attempt.id}`);
}

/**
 * Handles a payment app's webhook for a store: checks it (signature and time, or the
 * provider's own check), handles each event once, then reads the payment or refund from the
 * provider and applies that.
 *
 * @param deps - The database, connectors and cipher.
 * @param appId - The app the webhook is addressed to.
 * @param storeId - The store, from the webhook's address.
 * @param headers - The request's headers.
 * @param body - The raw body.
 * @returns `handled`, `duplicate` (seen before) or `ignored` (not one of ours).
 * @throws PaymentError `NOT_FOUND` (no such app or connection), `INVALID_SIGNATURE`.
 * @see startOrderPayment - the payment it answers.
 */
export async function handlePaymentWebhook(
  deps: PaymentDependencies,
  appId: string,
  storeId: string,
  headers: Headers,
  body: string,
): Promise<'handled' | 'duplicate' | 'ignored'> {
  if (!z.uuid().safeParse(storeId).success) throw new PaymentError('NOT_FOUND');
  const app = await runInTenantContext(deps.database, { storeId }, (tx) =>
    resolveStorePaymentApp(deps, tx, storeId, appId),
  );
  if (!app) throw new PaymentError('NOT_FOUND');
  const event = await app.provider.verifyWebhook(headers, body);
  if (!event) throw new PaymentError('INVALID_SIGNATURE');
  // A dispute (P5-07): handled once, it alerts the store's people and is in the store's
  // activity log (P5-14, by "System"); nothing else is kept.
  const { dispute } = event;
  if (dispute) {
    const account = await runInPublicStoreContext(deps.database, storeId, (tx) =>
      readPublicStoreAccount(tx),
    );
    return runInTransaction(deps.database, async (client) => {
      const outcome = await runInTenantContext(client, { storeId }, async (tx) => {
        const [fresh] = await tx
          .insert(paymentEvents)
          .values({ storeId, appId, eventId: event.eventId, type: event.type })
          .onConflictDoNothing()
          .returning({ id: paymentEvents.id });
        if (!fresh) return 'duplicate';
        await recordAppConnectionEvent(tx, appId, event.type);
        await recordOutboxEvent(tx, storeId, {
          kind: 'payment.disputeOpened',
          payload: { appId, ...dispute },
        });
        return 'handled';
      });
      if (outcome === 'handled' && account) {
        await recordAuditEvent(client, SYSTEM_AUDIT_ACTOR, {
          accountId: account.accountId,
          storeIds: [storeId],
          action: 'payments.disputeOpened',
          details: {
            app: appId,
            amount: dispute.amount,
            currency: dispute.currency,
            reason: dispute.reason,
          },
        });
      }
      return outcome;
    });
  }
  const [known] = await runInTenantContext(deps.database, { storeId }, (tx) =>
    tx
      .select({ id: paymentAttempts.id })
      .from(paymentAttempts)
      .where(
        and(eq(paymentAttempts.appId, appId), eq(paymentAttempts.providerRef, event.paymentRef)),
      ),
  );
  if (!known) return 'ignored';
  // Read from the provider first, outside the store's transaction.
  const payment = await readSettledProviderPayment(app.provider, known, event.paymentRef);
  const refund = event.refundRef ? await app.provider.retrieveRefund(event.refundRef) : null;
  return runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [attempt] = await tx
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, known.id))
      .for('update');
    if (!attempt || attempt.id !== payment.metadata['paymentId']) return 'ignored';
    const [fresh] = await tx
      .insert(paymentEvents)
      .values({ storeId, appId, eventId: event.eventId, type: event.type })
      .onConflictDoNothing()
      .returning({ id: paymentEvents.id });
    if (!fresh) return 'duplicate';
    await recordAppConnectionEvent(tx, appId, event.type);
    if (refund && event.refundRef) {
      await applyProviderRefund(tx, storeId, event.refundRef, refund.status);
      return 'handled';
    }
    await applyProviderPayment(tx, storeId, attempt, payment);
    return 'handled';
  });
}

/**
 * Reads a card order's open payment from its provider and applies it, for the shopper coming
 * back from the provider's page: the result shows even before the webhook lands (and PayPal's
 * approved payment is taken).
 *
 * @param deps - The database, connectors and cipher.
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The payment's state afterwards.
 * @throws PaymentError `NOT_FOUND`.
 * @see readOrderPaymentState - what it answers.
 */
export async function syncOrderPayment(
  deps: PaymentDependencies,
  storeId: string,
  orderId: string,
): Promise<OrderPaymentState> {
  if (!z.uuid().safeParse(storeId).success || !z.uuid().safeParse(orderId).success) {
    throw new PaymentError('NOT_FOUND');
  }
  const open = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [latest] = await tx
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.orderId, orderId))
      .orderBy(desc(paymentAttempts.attempt))
      .limit(1);
    if (!latest?.providerRef || latest.status === 'succeeded' || latest.status === 'canceled') {
      return null;
    }
    const app = await resolveStorePaymentApp(deps, tx, storeId, latest.appId);
    return app ? { attempt: latest, provider: app.provider, ref: latest.providerRef } : null;
  });
  if (open) {
    const payment = await readSettledProviderPayment(open.provider, open.attempt, open.ref);
    await runInTenantContext(deps.database, { storeId }, async (tx) => {
      const [attempt] = await tx
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.id, open.attempt.id))
        .for('update');
      if (attempt && attempt.id === payment.metadata['paymentId']) {
        await applyProviderPayment(tx, storeId, attempt, payment);
      }
    });
  }
  return readOrderPaymentState(deps.database, storeId, orderId);
}

/**
 * Applies a refund's state from the provider: the order's refund is settled once.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param refundRef - The provider's refund reference.
 * @param status - Its state at the provider.
 * @returns Resolves once applied.
 */
async function applyProviderRefund(
  tx: TenantTransaction,
  storeId: string,
  refundRef: string,
  status: 'pending' | 'succeeded' | 'failed',
): Promise<void> {
  if (status === 'pending') return;
  const [sent] = await tx
    .update(paymentRefunds)
    .set({ status })
    .where(and(eq(paymentRefunds.providerRef, refundRef), eq(paymentRefunds.status, 'pending')))
    .returning();
  if (sent?.orderRefundId) {
    await applyOrderRefundResult(tx, storeId, sent.orderRefundId, status === 'succeeded');
  }
}

/**
 * Sends a refund to the provider of the attempt that took the money, once per key.
 *
 * @param deps - The database and the providers.
 * @param storeId - The store.
 * @param refund - The attempt (or the order, for its paid attempt), the order's refund, the
 *   amount and the key.
 * @returns Resolves once the provider has it (its answer comes by webhook).
 * @throws PermanentDeliveryError when there is nothing to refund (no paid attempt, no provider).
 */
async function sendRefundToProvider(
  deps: PaymentDependencies,
  storeId: string,
  refund: {
    readonly attemptId?: string | undefined;
    readonly orderId?: string | undefined;
    readonly orderRefundId: string | null;
    readonly amount: number;
    readonly idempotencyKey: string;
  },
): Promise<void> {
  const { attempt, sent } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [paid] = await tx
      .select()
      .from(paymentAttempts)
      .where(
        and(
          refund.attemptId
            ? eq(paymentAttempts.id, refund.attemptId)
            : eq(paymentAttempts.orderId, refund.orderId ?? ''),
          eq(paymentAttempts.status, 'succeeded'),
        ),
      )
      .limit(1);
    if (!paid?.providerRef) throw new PermanentDeliveryError('no paid card attempt to refund');
    await tx
      .insert(paymentRefunds)
      .values({
        storeId,
        attemptId: paid.id,
        orderRefundId: refund.orderRefundId,
        idempotencyKey: refund.idempotencyKey,
        amount: refund.amount,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.idempotencyKey, refund.idempotencyKey));
    return { attempt: paid, sent: row };
  });
  if (!sent || sent.providerRef) return;
  const app = await runInTenantContext(deps.database, { storeId }, (tx) =>
    resolveStorePaymentApp(deps, tx, storeId, attempt.appId),
  );
  // Without a connection (the merchant disconnected), the refund waits for them to reconnect.
  if (!app || !attempt.providerRef) throw new Error('no connected provider for the app');
  const answer = await app.provider.refundPayment(
    attempt.providerRef,
    refund.amount,
    refund.idempotencyKey,
  );
  await runInTenantContext(deps.database, { storeId }, async (tx) => {
    await tx
      .update(paymentRefunds)
      .set({ providerRef: answer.id })
      .where(eq(paymentRefunds.id, sent.id));
    if (answer.status !== 'pending') {
      await applyProviderRefund(tx, storeId, answer.id, answer.status);
    }
  });
}

/**
 * The payments module's event consumer: refunds the orders send to the payment app
 * (`order.refundSubmitted`), and payments that came after their order ended
 * (`payment.refundDue`).
 *
 * @param deps - The database and the providers.
 * @returns The consumer.
 * @see applyOrderRefundResult - where each refund ends.
 */
export function createPaymentConsumers(deps: PaymentDependencies): OutboxConsumer[] {
  return [
    {
      name: 'payment-refunds',
      kinds: PAYMENT_CONSUMER_KINDS,
      handle: async ({ storeId, kind, payload }) => {
        const amount = Number(payload['amount']);
        if (!Number.isSafeInteger(amount) || amount <= 0) {
          throw new PermanentDeliveryError('a refund without an amount');
        }
        if (kind === 'order.refundSubmitted') {
          const refundId = String(payload['refundId']);
          await sendRefundToProvider(deps, storeId, {
            orderId: String(payload['orderId']),
            orderRefundId: refundId,
            amount,
            idempotencyKey: `refund:${refundId}`,
          });
          return;
        }
        const attemptId = String(payload['attemptId']);
        await sendRefundToProvider(deps, storeId, {
          attemptId,
          orderRefundId: null,
          amount,
          idempotencyKey: `auto-refund:${attemptId}`,
        });
      },
    },
  ];
}
