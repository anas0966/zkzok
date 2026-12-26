/**
 * A card order's payment step, on its own page (P5-05, ADR-0030; the owner's decision: the
 * order first, then its payment). While the order waits for its card, its page frames the
 * payment app's fields (its origin alone is allowed), says why a card did not go through (146),
 * and offers cash on delivery instead. Without JavaScript the shopper pays on the provider's
 * page and comes back. The order is paid only when the provider's webhook says so; the page
 * only reads that.
 * @module storefront
 */
import type { OrderPaymentState } from '@zkzok/core/payments';
import type { CheckoutApiClient, OrderViewJson } from './checkout-api.ts';

/** How long a page coming back from the provider waits for its webhook: 6 × 0.5 s. */
const RETURN_WAIT_TRIES = 6;
const RETURN_WAIT_MS = 500;

/** The card step's actions on an order's address. */
export type CardPaymentAction = 'pay' | 'payment' | 'cash-on-delivery';

/** What the card step needs of the page's context. */
export interface CardPaymentContext {
  readonly request: Request;
  /** `''` for the store's default language, `/en` otherwise. */
  readonly prefix: string;
  readonly store: { readonly id: string };
  readonly checkoutApi: CheckoutApiClient;
}

/** What a card action answers: a page to go to, or the payment's state as JSON. */
export type CardPaymentActionResult =
  | { readonly kind: 'redirect'; readonly location: string; readonly cookies: readonly string[] }
  | { readonly kind: 'json'; readonly status: number; readonly body: unknown };

/** Why the last card did not go through, as the page says it (never the bank's detail). */
type CardFailure = 'declined' | 'authentication';

/** A card order's payment step, as the theme's `order.card_payment` shows it. */
export interface CardPaymentView {
  readonly theme: {
    readonly fields_url: string | null;
    readonly redirect_only: boolean;
    readonly unavailable: boolean;
    readonly failure: CardFailure | null;
    readonly redirect_url: string;
    readonly state_url: string;
    readonly cod_url: string;
  };
  /** The origins the page may frame: the payment app's fields. */
  readonly frameSources: readonly string[];
}

/**
 * Tells whether an order's page is its card payment step: paid by card, still waiting.
 *
 * @param order - The order.
 * @returns True while it waits for its card payment.
 */
export function isOrderAwaitingCard(
  order: Pick<OrderViewJson, 'paymentMethod' | 'status'>,
): boolean {
  return order.paymentMethod === 'card' && order.status === 'awaiting_payment';
}

/**
 * Reads a provider's failure code as the page says it: a failed or cancelled bank check, or a
 * declined card (any other reason).
 *
 * @param state - The payment's state.
 * @returns The failure to show, or `null`.
 */
function readCardFailure(state: OrderPaymentState | null): CardFailure | null {
  if (!state?.failureCode || state.status !== 'pending') return null;
  return state.failureCode.startsWith('authentication') ? 'authentication' : 'declined';
}

/**
 * Handles a card order's actions: the provider's page without JavaScript (`pay`), the state for
 * the island (`payment`), and cash on delivery instead (`cash-on-delivery`, posted).
 *
 * @param context - The request, store, prefix and client.
 * @param token - The order's tracking token.
 * @param action - The action.
 * @returns Where to go, or the state.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 * @see describeCardPaymentForTheme - the page itself.
 */
export async function handleCardPaymentAction(
  context: CardPaymentContext,
  token: string,
  action: CardPaymentAction,
): Promise<CardPaymentActionResult> {
  const { request, store, checkoutApi } = context;
  const page = `${context.prefix}/orders/${token}`;
  const address = request.headers.get('CF-Connecting-IP');
  if (action === 'payment') {
    const state = await checkoutApi.readPayment(store.id, token);
    return state
      ? { kind: 'json', status: 200, body: state }
      : { kind: 'json', status: 404, body: { error: { code: 'not_found' } } };
  }
  if (action === 'cash-on-delivery') {
    if (request.method !== 'POST') return { kind: 'redirect', location: page, cookies: [] };
    const answer = await checkoutApi.moveToCashOnDelivery(store.id, token, address);
    const notice = 'ok' in answer ? 'switched_cod' : answer.refused;
    return { kind: 'redirect', location: `${page}?notice=${notice}`, cookies: [] };
  }
  // The provider's own page, for a browser that runs no fields: it sends the shopper back.
  const returnUrl = new URL(`${page}?payment=return`, request.url).toString();
  const answer = await checkoutApi.startPayment(store.id, token, address, returnUrl, false);
  if ('ok' in answer && answer.ok.kind === 'redirect') {
    return { kind: 'redirect', location: answer.ok.url, cookies: [] };
  }
  const notice = 'ok' in answer ? 'unavailable' : answer.refused;
  return { kind: 'redirect', location: `${page}?notice=${notice}`, cookies: [] };
}

/**
 * Waits a moment, on the way back from the provider's page, for its webhook to settle the
 * payment, so the page shows the result rather than "waiting".
 *
 * @param context - The store and client.
 * @param token - The order's tracking token.
 * @param sleep - How to wait (tests pass a fake).
 * @returns Whether the order changed (paid, or no longer waiting).
 */
export async function waitForCardPaymentResult(
  context: Pick<CardPaymentContext, 'store' | 'checkoutApi'>,
  token: string,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
): Promise<boolean> {
  for (let tries = 0; tries < RETURN_WAIT_TRIES; tries += 1) {
    const state = await context.checkoutApi.readPayment(context.store.id, token);
    if (!state || state.paid || !state.awaiting) return true;
    if (readCardFailure(state)) return false;
    await sleep(RETURN_WAIT_MS);
  }
  return false;
}

/**
 * Describes a card order's payment step for the theme: the provider's fields (started or
 * resumed, on the same attempt), why the last card did not go through, and where its other
 * ways go.
 *
 * @param context - The request, store, prefix and client.
 * @param token - The order's tracking token.
 * @returns The theme's `order.card_payment`, and the origins the page may frame.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 * @see handleCardPaymentAction - its actions.
 */
export async function describeCardPaymentForTheme(
  context: CardPaymentContext,
  token: string,
): Promise<CardPaymentView> {
  const { request, store, checkoutApi } = context;
  const page = `${context.prefix}/orders/${token}`;
  const returnUrl = new URL(`${page}?payment=return`, request.url).toString();
  const started = await checkoutApi.startPayment(
    store.id,
    token,
    request.headers.get('CF-Connecting-IP'),
    returnUrl,
    true,
  );
  const fields = 'ok' in started && started.ok.kind === 'fields' ? started.ok : null;
  const state = await checkoutApi.readPayment(store.id, token);
  return {
    theme: {
      fields_url: fields?.fieldsUrl ?? null,
      // An app that takes cards on its own page (PayPal) is paid there, as without JavaScript;
      // with no app taking cards now, only cash on delivery is left.
      redirect_only: 'ok' in started && started.ok.kind === 'redirect',
      unavailable: !('ok' in started),
      failure: readCardFailure(state),
      redirect_url: `${page}/pay`,
      state_url: `${page}/payment`,
      cod_url: `${page}/cash-on-delivery`,
    },
    frameSources: fields ? [fields.origin] : [],
  };
}
