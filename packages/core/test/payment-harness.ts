// The payments' test harness (P5-05): an in-memory provider that keeps payments and refunds
// and signs its webhooks like a real one, and a shop that takes cards (verified, with Stripe).
import {
  WEBHOOK_SIGNATURE_HEADER,
  signWebhookBody,
  verifyWebhookSignature,
  type PaymentProvider,
  type ProviderPayment,
  type ProviderRefund,
} from '@zkzok/app-sdk/payments';
import { runInTenantContext } from '@zkzok/db';
import { addStoreApp } from '../src/modules/apps/index.ts';
import type { PaymentDependencies } from '../src/modules/payments/index.ts';
import { storeVerifications } from '../src/modules/verification/index.ts';
import { createOrderShop, type OrderShop } from './order-harness.ts';
import { client } from './store-harness.ts';

/** The fake provider's webhook secret. */
const SECRET = 'whsec_fake';

/** A webhook as the provider would send it. */
export interface FakeWebhook {
  readonly headers: Headers;
  readonly body: string;
}

/** The in-memory provider and what tests do with it. */
export interface FakePaymentProvider extends PaymentProvider {
  /** Every `createPayment` call's idempotency key, in order. */
  readonly createKeys: string[];
  /** Every `refundPayment` call, in order. */
  readonly refundCalls: { paymentRef: string; amount: number; key: string }[];
  /**
   * Changes a payment as the shopper's card or bank would, and returns its signed webhook.
   *
   * @param paymentRef - The payment.
   * @param change - Its new state and failure, and optionally another amount.
   * @returns The webhook.
   */
  settle(
    paymentRef: string,
    change: Partial<Pick<ProviderPayment, 'status' | 'failureCode' | 'amount'>>,
  ): FakeWebhook;
  /**
   * Settles a refund and returns its signed webhook.
   *
   * @param refundRef - The refund.
   * @param status - Its result.
   * @returns The webhook.
   */
  settleRefund(refundRef: string, status: 'succeeded' | 'failed'): FakeWebhook;
  /** The latest payment's reference. */
  readonly lastPaymentRef: () => string;
}

/**
 * Creates the in-memory provider.
 *
 * @returns The provider.
 */
export function createFakePaymentProvider(): FakePaymentProvider {
  const payments = new Map<string, ProviderPayment>();
  const byKey = new Map<string, string>();
  const refunds = new Map<string, ProviderRefund & { paymentRef: string }>();
  const createKeys: string[] = [];
  const refundCalls: { paymentRef: string; amount: number; key: string }[] = [];
  let events = 0;
  let last = '';
  const sign = (body: object): FakeWebhook => {
    const text = JSON.stringify(body);
    return {
      body: text,
      headers: new Headers({ [WEBHOOK_SIGNATURE_HEADER]: signWebhookBody(SECRET, text) }),
    };
  };
  const find = (ref: string): ProviderPayment => {
    const payment = payments.get(ref);
    if (!payment) throw new Error(`no payment ${ref}`);
    return payment;
  };
  return {
    createKeys,
    refundCalls,
    lastPaymentRef: () => last,
    createPayment(request) {
      createKeys.push(request.idempotencyKey);
      const known = byKey.get(request.idempotencyKey);
      const id = known ?? `pay_${String(payments.size + 1)}_${crypto.randomUUID().slice(0, 8)}`;
      if (!known) {
        payments.set(id, {
          id,
          status: 'requiresPaymentMethod',
          amount: request.amount,
          currency: request.currency,
          failureCode: null,
          metadata: { ...request.metadata },
        });
        byKey.set(request.idempotencyKey, id);
      }
      last = id;
      return Promise.resolve({
        payment: find(id),
        entry:
          request.entry === 'fields'
            ? {
                kind: 'fields',
                origin: 'https://fields.test',
                fieldsUrl: `https://fields.test/${id}`,
              }
            : { kind: 'redirect', url: `https://pay.test/${id}` },
      });
    },
    retrievePayment: (ref) => Promise.resolve(find(ref)),
    capturePayment: (ref) => Promise.resolve(find(ref)),
    voidPayment: (ref) => Promise.resolve(find(ref)),
    refundPayment(ref, amount, key) {
      refundCalls.push({ paymentRef: ref, amount, key });
      const id = `re_${key}`;
      if (!refunds.has(id)) refunds.set(id, { id, status: 'pending', amount, paymentRef: ref });
      return Promise.resolve({ id, status: 'pending', amount });
    },
    retrieveRefund(ref) {
      const refund = refunds.get(ref);
      if (!refund) return Promise.reject(new Error(`no refund ${ref}`));
      return Promise.resolve({ id: refund.id, status: refund.status, amount: refund.amount });
    },
    verifyWebhook(headers, body) {
      if (!verifyWebhookSignature(SECRET, body, headers.get(WEBHOOK_SIGNATURE_HEADER))) return null;
      const event = JSON.parse(body) as {
        id: string;
        type: string;
        paymentRef: string;
        refundRef: string | null;
      };
      return {
        eventId: event.id,
        type: event.type,
        paymentRef: event.paymentRef,
        refundRef: event.refundRef,
        metadata: find(event.paymentRef).metadata,
      };
    },
    settle(ref, change) {
      payments.set(ref, { ...find(ref), ...change });
      events += 1;
      return sign({
        id: `evt_${String(events)}_${ref}`,
        type: 'payment.updated',
        paymentRef: ref,
        refundRef: null,
      });
    },
    settleRefund(ref, status) {
      const refund = refunds.get(ref);
      if (!refund) throw new Error(`no refund ${ref}`);
      refunds.set(ref, { ...refund, status });
      events += 1;
      return sign({
        id: `evt_${String(events)}_${ref}`,
        type: `refund.${status}`,
        paymentRef: refund.paymentRef,
        refundRef: ref,
      });
    },
  };
}

/**
 * The payments' dependencies with one provider playing Stripe (fields in the page).
 *
 * @param provider - The provider.
 * @returns The dependencies.
 */
export function createPaymentDeps(provider: PaymentProvider): PaymentDependencies {
  return {
    database: client,
    providers: (appId) => (appId === 'stripe' ? { provider, entry: 'fields' } : null),
  };
}

/**
 * Marks a store's business verified, as the platform's review would (P5-04).
 *
 * @param storeId - The store.
 * @returns Resolves once verified.
 */
export async function markStoreVerifiedForTest(storeId: string): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .insert(storeVerifications)
      .values({ storeId, status: 'verified', verifiedAt: new Date() })
      .onConflictDoUpdate({
        target: storeVerifications.storeId,
        set: { status: 'verified', verifiedAt: new Date() },
      }),
  );
}

/**
 * A shop that takes cards: verified, with Stripe installed.
 *
 * @returns The shop.
 */
export async function createCardShop(): Promise<OrderShop> {
  const shop = await createOrderShop();
  await markStoreVerifiedForTest(shop.storeId);
  await addStoreApp(client, shop.owner, shop.storeId, 'stripe', 'free');
  return shop;
}
