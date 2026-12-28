// The payments' test harness (P5-05, P5-06): an in-memory provider that keeps payments and
// refunds and signs its webhooks like a real one, a connector that connects it with test keys,
// and a shop that takes cards (verified, with Stripe connected).
import {
  WEBHOOK_SIGNATURE_HEADER,
  signWebhookBody,
  verifyWebhookSignature,
  type PaymentAppConnector,
  type PaymentProvider,
  type ProviderPayment,
  type ProviderRefund,
} from '@zkzok/app-sdk/payments';
import { randomBytes } from 'node:crypto';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import type { AppConnectionDependencies } from '../src/modules/apps/index.ts';
import type { PaymentDependencies } from '../src/modules/payments/index.ts';
import { enableTestCardPayments } from '../src/testing/verification.ts';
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
  /** Every `capturePayment` call's key, in order. */
  readonly captureKeys: string[];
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
  /**
   * Signs a dispute event, as the provider sends one (P5-07).
   *
   * @param id - The event's id.
   * @param dispute - The dispute.
   * @returns The webhook.
   */
  signDispute(
    id: string,
    dispute: { id: string; amount: number; currency: string; reason: string },
  ): FakeWebhook;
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
  const captureKeys: string[] = [];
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
    captureKeys,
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
    capturePayment(ref, key) {
      captureKeys.push(key);
      const payment = find(ref);
      // An approved payment is taken once.
      if (payment.status === 'requiresCapture')
        payments.set(ref, { ...payment, status: 'succeeded' });
      return Promise.resolve(find(ref));
    },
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
    signDispute(id, dispute) {
      return sign({ id, type: 'dispute.created', paymentRef: '', refundRef: null, dispute });
    },
    verifyWebhook(headers, body) {
      if (!verifyWebhookSignature(SECRET, body, headers.get(WEBHOOK_SIGNATURE_HEADER))) {
        return Promise.resolve(null);
      }
      const event = JSON.parse(body) as {
        id: string;
        type: string;
        paymentRef: string;
        refundRef: string | null;
        dispute?: { id: string; amount: number; currency: string; reason: string };
      };
      if (event.dispute) {
        return Promise.resolve({
          eventId: event.id,
          type: event.type,
          paymentRef: '',
          refundRef: null,
          metadata: {},
          dispute: event.dispute,
        });
      }
      return Promise.resolve({
        eventId: event.id,
        type: event.type,
        paymentRef: event.paymentRef,
        refundRef: event.refundRef,
        metadata: find(event.paymentRef).metadata,
      });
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

/** What the fake connector was asked, for the connection tests. */
export interface FakeConnectorCalls {
  readonly registered: string[];
  readonly removed: string[];
}

/** The cipher the payment tests seal keys with. */
export const TEST_CIPHER = createLocalFieldCipher(randomBytes(32));

/**
 * A connector for the fake provider, playing Stripe: test keys `pk_test_sim_…`/`sk_test_sim_…`
 * are accepted (one containing `reject` is refused, `down` is unreachable), and its webhook is
 * registered with an id and a secret.
 *
 * @param provider - The provider it builds.
 * @param calls - Where it records its webhook calls.
 * @returns The connector.
 */
export function createFakeConnector(
  provider: PaymentProvider,
  calls: FakeConnectorCalls = { registered: [], removed: [] },
): PaymentAppConnector {
  return {
    credentialFields: [
      { name: 'publishableKey', secret: false },
      { name: 'secretKey', secret: true },
    ],
    currencies: ['JOD', 'USD'],
    entry: 'fields',
    readDashboardUrl: (mode) => `https://dashboard.fake.test/${mode}`,
    checkCredentials(credentials, mode) {
      const keys = [credentials['publishableKey'] ?? '', credentials['secretKey'] ?? ''];
      if (keys.some((key) => key.includes('down'))) return Promise.resolve('unreachable');
      if (keys.some((key) => key.includes('reject'))) return Promise.resolve('invalid');
      return Promise.resolve(
        keys.every((key) => key.includes(`_${mode}_`)) ? null : 'modeMismatch',
      );
    },
    registerWebhook(_credentials, _mode, url) {
      calls.registered.push(url);
      return Promise.resolve({
        id: `we_${String(calls.registered.length)}`,
        secret: 'whsec_store',
      });
    },
    removeWebhook(_credentials, _mode, webhookId) {
      calls.removed.push(webhookId);
      return Promise.resolve();
    },
    createProvider: () => provider,
  };
}

/**
 * The payments' dependencies with one provider playing Stripe (fields in the page).
 *
 * @param provider - The provider.
 * @param calls - Where the connector records its webhook calls.
 * @returns The dependencies.
 */
export function createPaymentDeps(
  provider: PaymentProvider,
  calls?: FakeConnectorCalls,
): PaymentDependencies & AppConnectionDependencies {
  const connector = createFakeConnector(provider, calls);
  const apps = (appId: string) => (appId === 'stripe' ? connector : null);
  return {
    database: client,
    cipher: TEST_CIPHER,
    webhookBaseUrl: 'https://api.zkzok.test',
    apps,
    connectors: apps,
  };
}

/**
 * A shop that takes cards: verified, with Stripe installed and connected.
 *
 * @param deps - The payments' dependencies it connects with.
 * @returns The shop.
 */
export async function createCardShop(deps: PaymentDependencies): Promise<OrderShop> {
  const shop = await createOrderShop();
  await enableTestCardPayments(deps, shop.owner, shop.storeId);
  return shop;
}
