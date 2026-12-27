/**
 * A card order's payment as the orders see it (P5-05, ADR-0030): what the payments module may
 * charge, the provider's confirmed payment making the order paid and confirmed, and a failed
 * attempt on its timeline. The payments module calls these in its store's transaction.
 * @module orders
 */
import type { TenantTransaction } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { recordOutboxEvent } from '../events/index.ts';
import { OrderError } from './errors.ts';
import type { OrderStatus, PaymentStatus } from './rules.ts';
import { orders } from './schema.ts';
import { recordOrderEvent } from './timeline.ts';

/** A card order as its payment needs it. */
export interface CardOrderFacts {
  readonly id: string;
  readonly number: number;
  readonly status: OrderStatus;
  readonly paymentStatus: PaymentStatus;
  /** The amount to charge, in minor units: the saved order's total, never the browser's. */
  readonly total: number;
  readonly currency: string;
  /** Who pays, for the provider's page (P5-06): the shipping name, phone and email. */
  readonly customer: PaymentCustomer;
}

/** The shopper as a payment provider asks for them. */
export interface PaymentCustomer {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string | null;
  /** As typed at checkout, in international form (`+962…`). */
  readonly phone: string;
}

/** What a confirmed payment did to its order. */
export type CardPaymentOutcome =
  /** The order is now paid and confirmed. */
  | 'paid'
  /** It was paid already (a repeated event). */
  | 'alreadyPaid'
  /** It no longer waits for a payment (cancelled after its 30 minutes): pay the money back. */
  | 'notAwaiting'
  /** The provider's amount or currency is not the order's: left unpaid and recorded. */
  | 'amountMismatch';

/**
 * Reads a card order, locked for the payment's change.
 *
 * @param tx - The store's transaction.
 * @param orderId - The order.
 * @returns The order's payment facts.
 * @throws OrderError `NOT_FOUND`, or `INVALID_STATE` for an order not paid by card.
 */
export async function readCardOrderForPayment(
  tx: TenantTransaction,
  orderId: string,
): Promise<CardOrderFacts> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!order) throw new OrderError('NOT_FOUND');
  if (order.paymentMethod !== 'card') throw new OrderError('INVALID_STATE');
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    paymentStatus: order.paymentStatus,
    total: order.total,
    currency: order.currency,
    customer: {
      firstName: order.shippingAddress.firstName,
      lastName: order.shippingAddress.lastName,
      email: order.email,
      phone: order.phone,
    },
  };
}

/**
 * Applies a payment the provider confirmed: the order becomes paid and confirmed, and
 * `order.paid` follows, when it still waits and the amount and currency are its own.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param orderId - The order.
 * @param paid - What the provider says was paid.
 * @returns What it did.
 * @throws OrderError `NOT_FOUND`.
 * @see readCardOrderForPayment - the order's lock.
 */
export async function applyCardPaymentToOrder(
  tx: TenantTransaction,
  storeId: string,
  orderId: string,
  paid: { readonly amount: number; readonly currency: string },
): Promise<CardPaymentOutcome> {
  // An order moved to cash on delivery (screen 146) is no card order any more: the money goes back.
  const order = await readCardOrderForPayment(tx, orderId).catch((error: unknown) => {
    if (error instanceof OrderError && error.code === 'INVALID_STATE') return null;
    throw error;
  });
  if (!order) return 'notAwaiting';
  if (order.paymentStatus !== 'pending') return 'alreadyPaid';
  if (order.status !== 'awaiting_payment') return 'notAwaiting';
  if (paid.amount !== order.total || paid.currency.toUpperCase() !== order.currency) {
    await recordOrderEvent(tx, {
      orderId,
      storeId,
      kind: 'paymentFailed',
      actor: { type: 'system' },
      note: 'amount_mismatch',
    });
    return 'amountMismatch';
  }
  await tx
    .update(orders)
    .set({ status: 'confirmed', paymentStatus: 'paid', confirmedAt: new Date() })
    .where(eq(orders.id, orderId));
  await recordOrderEvent(tx, { orderId, storeId, kind: 'paidByCard', actor: { type: 'system' } });
  await recordOutboxEvent(tx, storeId, {
    kind: 'order.paid',
    payload: { orderId, number: order.number },
  });
  return 'paid';
}

/**
 * Records a failed card attempt on the order's timeline (declined, or the bank check failed);
 * the order keeps waiting for another card until its time runs out.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param orderId - The order.
 * @param reason - The provider's code, e.g. `card_declined`.
 * @returns Resolves once recorded.
 */
export async function recordCardPaymentFailure(
  tx: TenantTransaction,
  storeId: string,
  orderId: string,
  reason: string,
): Promise<void> {
  await recordOrderEvent(tx, {
    orderId,
    storeId,
    kind: 'paymentFailed',
    actor: { type: 'system' },
    note: reason.slice(0, 100),
  });
}
