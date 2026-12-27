/**
 * The payments module's services (P5-05, ADR-0030): whether a store takes cards, starting an
 * order's card payment with its app's provider, the provider's signed webhooks making the
 * order paid (from the provider's state, never the browser's), and refunds sent to the
 * provider. Its consumer sends the refunds the orders ask for.
 * @module payments
 */
import type { PaymentEntry, ProviderPayment } from '@zkzok/app-sdk/payments';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { listApprovedStoreAppIds } from '../apps/index.ts';
import { PermanentDeliveryError, recordOutboxEvent, type OutboxConsumer } from '../events/index.ts';
import {
  applyCardPaymentToOrder,
  readCardOrderForPayment,
  recordCardPaymentFailure,
  applyOrderRefundResult,
  requireOrdersAccess,
} from '../orders/index.ts';
import { isStoreVerified } from '../verification/index.ts';
import {
  PAYMENT_CONSUMER_KINDS,
  type PaymentAttemptStatus,
  type PaymentProviderRegistry,
  type ResolvedPaymentApp,
} from './catalog.ts';
import { PaymentError } from './errors.ts';
import { paymentAttempts, paymentEvents, paymentRefunds } from './schema.ts';

/** What the payments services need. */
export interface PaymentDependencies {
  readonly database: DatabaseClient;
  /** Each payment app's provider (the simulator until P5-06's adapters). */
  readonly providers: PaymentProviderRegistry;
}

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
  succeeded: 'succeeded',
  failed: 'failed',
  canceled: 'canceled',
};

/**
 * Picks the payment app that takes a store's cards: the first installed, approved app of the
 * payments category with a provider, in a verified store.
 *
 * @param deps - The database and the providers.
 * @param tx - The store's transaction.
 * @returns The app's id and provider, or `null` when the store takes no cards.
 */
async function selectCardPaymentApp(
  deps: PaymentDependencies,
  tx: TenantTransaction,
): Promise<{ readonly appId: string; readonly app: ResolvedPaymentApp } | null> {
  if (!(await isStoreVerified(tx))) return null;
  for (const appId of await listApprovedStoreAppIds(tx, 'payments')) {
    const app = deps.providers(appId);
    if (app) return { appId, app };
  }
  return null;
}

/**
 * Tells whether a store takes cards now: verified, with a payment app whose provider is
 * reachable (the checkout's `isCardPaymentReady`).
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
  return runInTenantContext(deps.database, { storeId }, async (tx) =>
    Boolean(await selectCardPaymentApp(deps, tx)),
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
  const { attempt, app } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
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
      const resumed = deps.providers(latest.appId);
      if (!resumed) throw new PaymentError('UNAVAILABLE');
      return { attempt: latest, app: resumed };
    }
    if (latest?.status === 'succeeded') throw new PaymentError('INVALID_STATE');
    const chosen = await selectCardPaymentApp(deps, tx);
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
    return { attempt: created, app: chosen.app };
  });
  const started = await app.provider.createPayment({
    amount: attempt.amount,
    currency: attempt.currency,
    metadata: { storeId, orderId, paymentId: attempt.id },
    returnUrl,
    entry: canRunFields ? app.entry : 'redirect',
    idempotencyKey: attempt.idempotencyKey,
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
 * Handles a payment app's webhook: checks its signature and time, handles each event once,
 * then reads the payment or refund from the provider and applies that.
 *
 * @param deps - The database and the providers.
 * @param appId - The app the webhook is addressed to.
 * @param headers - The request's headers.
 * @param body - The raw body.
 * @returns `handled`, `duplicate` (seen before) or `ignored` (not one of ours).
 * @throws PaymentError `NOT_FOUND` (no such app), `INVALID_SIGNATURE`.
 * @see startOrderPayment - the payment it answers.
 */
export async function handlePaymentWebhook(
  deps: PaymentDependencies,
  appId: string,
  headers: Headers,
  body: string,
): Promise<'handled' | 'duplicate' | 'ignored'> {
  const app = deps.providers(appId);
  if (!app) throw new PaymentError('NOT_FOUND');
  const event = app.provider.verifyWebhook(headers, body);
  if (!event) throw new PaymentError('INVALID_SIGNATURE');
  const storeId = event.metadata['storeId'] ?? '';
  const paymentId = event.metadata['paymentId'] ?? '';
  if (!z.uuid().safeParse(storeId).success || !z.uuid().safeParse(paymentId).success) {
    return 'ignored';
  }
  // Read from the provider first, outside the store's transaction.
  const payment = await app.provider.retrievePayment(event.paymentRef);
  const refund = event.refundRef ? await app.provider.retrieveRefund(event.refundRef) : null;
  return runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [attempt] = await tx
      .select()
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.id, paymentId),
          eq(paymentAttempts.appId, appId),
          eq(paymentAttempts.providerRef, event.paymentRef),
        ),
      )
      .for('update');
    if (!attempt || attempt.id !== payment.metadata['paymentId']) return 'ignored';
    const [fresh] = await tx
      .insert(paymentEvents)
      .values({ storeId, appId, eventId: event.eventId, type: event.type })
      .onConflictDoNothing()
      .returning({ id: paymentEvents.id });
    if (!fresh) return 'duplicate';
    if (refund && event.refundRef) {
      await applyProviderRefund(tx, storeId, event.refundRef, refund.status);
      return 'handled';
    }
    await applyProviderPayment(tx, storeId, attempt, payment);
    return 'handled';
  });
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
  const app = deps.providers(attempt.appId);
  if (!app || !attempt.providerRef) throw new PermanentDeliveryError('no provider for the app');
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
