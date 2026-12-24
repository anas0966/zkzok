/**
 * Started checkouts and their reminder (P4-10; screens 63, 170): the contact a shopper typed
 * at the checkout is kept with their cart, the worker sends one reminder after the store's
 * delay, the reminder's link brings the cart back, and an order from the cart closes the
 * checkout (recovered when it came after the reminder). A shopper may stop the reminders.
 * @module cart
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, eq, gt, inArray, isNull, sql, sum } from 'drizzle-orm';
import { z } from 'zod';
import { startRepeatingPass } from '../../repeating-pass.ts';
import { recordOutboxEvent } from '../events/index.ts';
import { normalizePhoneNumber } from '../notifications/rules.ts';
import {
  createStoreTokenKey,
  type OnlineStoreDependencies,
  type ShopperChoice,
} from '../online-store/index.ts';
import { createCartToken, hashCartToken, isCartTokenShaped } from './rules.ts';
import {
  cartCheckouts,
  cartLines,
  cartReminderOptOuts,
  carts,
  storeCartRecovery,
} from './schema.ts';
import { calculateCartExpiry, describeCart, findCartByToken, type PricedCart } from './service.ts';

/** The event a due reminder records; the worker's `cart-reminders` consumer sends it. */
export const CART_REMINDER_EVENT = 'checkout.abandoned';

/** What saving a checkout's contact needs: the store's reads and the recovery links' key. */
export interface CartCheckoutDependencies extends OnlineStoreDependencies {
  /** The key reminder links are made with (`createCartRecoveryKey`). */
  readonly recoveryKey: Buffer;
}

/** The contact a shopper typed at the checkout. */
export interface CartCheckoutContactInput {
  readonly email?: string | null | undefined;
  readonly phone?: string | null | undefined;
  readonly firstName?: string | null | undefined;
  readonly lastName?: string | null | undefined;
}

/** A checkout's reminder, as the worker sends it. */
export interface CartReminder {
  readonly number: number;
  readonly email: string | null;
  readonly phone: string | null;
  readonly firstName: string;
  readonly locale: 'ar' | 'en';
  /** The link's token (`/cart/recover/<token>`, `/cart/unsubscribe/<token>`). */
  readonly recoveryToken: string;
  /** The cart, priced again in the shopper's market and language. */
  readonly cart: PricedCart;
}

/** A cart brought back by a reminder's link. */
export interface RestoredCart {
  /** The cart's new token, for the shopper's cookie (the old one stops working). */
  readonly cartToken: string;
  readonly itemCount: number;
}

/**
 * Makes the key reminder links are signed with, from the server's secret.
 *
 * @param secret - `AUTH_SECRET`.
 * @returns The key.
 * @see createStoreTokenKey - one key per purpose.
 */
export function createCartRecoveryKey(secret: string): Buffer {
  return createStoreTokenKey(secret, 'cart-recovery');
}

/**
 * Makes a checkout's reminder link token: unguessable without the server's key, the same
 * every time for the checkout, and shaped like a cart token.
 *
 * @param key - `createCartRecoveryKey`.
 * @param checkoutId - The checkout.
 * @returns The token (43 characters).
 */
export function createCartRecoveryToken(key: Buffer, checkoutId: string): string {
  return createHmac('sha256', key).update(`cart-checkout:${checkoutId}`).digest('base64url');
}

/**
 * Takes the fingerprint a reminder opt-out keeps of an email or a phone (the database's
 * `list_due_cart_reminders` computes the same).
 *
 * @param kind - `email` or `phone`.
 * @param value - The email (lower case) or the phone (E.164).
 * @returns SHA-256 in hex.
 */
export function hashCartReminderContact(kind: 'email' | 'phone', value: string): string {
  return createHash('sha256').update(`${kind}:${value}`, 'utf8').digest('hex');
}

/**
 * Whether a store id from a request can name a store (a UUID), before its context is opened.
 *
 * @param storeId - The id sent.
 * @returns Whether it is a UUID.
 */
function isStoreIdShaped(storeId: string): boolean {
  return z.uuid().safeParse(storeId).success;
}

/**
 * Lists the fingerprints of a checkout's email and phone, as its opt-outs keep them.
 *
 * @param checkout - The checkout's email and phone.
 * @param checkout.email - Its email.
 * @param checkout.phone - Its phone.
 * @returns One or two fingerprints.
 */
function listCheckoutContactHashes(checkout: {
  readonly email: string | null;
  readonly phone: string | null;
}): string[] {
  return [
    checkout.email ? hashCartReminderContact('email', checkout.email) : null,
    checkout.phone ? hashCartReminderContact('phone', checkout.phone) : null,
  ].filter((hash): hash is string => hash !== null);
}

/**
 * Reads a contact as the checkout keeps it: a lower-case email that looks like one, a phone
 * in E.164, a name within 100 characters. What does not read is dropped.
 *
 * @param input - What the shopper typed.
 * @returns The contact kept.
 */
function readCheckoutContact(input: CartCheckoutContactInput): {
  readonly email: string | null;
  readonly phone: string | null;
  readonly firstName: string;
  readonly lastName: string;
} {
  const email = (input.email ?? '').trim().toLowerCase();
  return {
    email: email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : null,
    phone: input.phone ? normalizePhoneNumber(input.phone) : null,
    firstName: (input.firstName ?? '').trim().slice(0, 100),
    lastName: (input.lastName ?? '').trim().slice(0, 100),
  };
}

/**
 * Takes the store's next checkout number (C-1001, C-1002…), creating its recovery settings
 * on the first one.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns The number.
 */
async function reserveCheckoutNumber(tx: TenantTransaction, storeId: string): Promise<number> {
  const [row] = await tx
    .insert(storeCartRecovery)
    .values({ storeId, lastCheckoutNumber: 1001 })
    .onConflictDoUpdate({
      target: storeCartRecovery.storeId,
      set: { lastCheckoutNumber: sql`${storeCartRecovery.lastCheckoutNumber} + 1` },
    })
    .returning({ number: storeCartRecovery.lastCheckoutNumber });
  return row?.number ?? 1001;
}

/**
 * Keeps the contact a shopper typed at the checkout with their cart: the first time opens
 * the store's checkout (with its number), later times update it and start its delay again.
 * Nothing is kept without an email or a phone that read, nor for an empty cart.
 *
 * @param deps - The store's reads and the recovery key.
 * @param storeId - The store.
 * @param cartToken - The shopper's cart token.
 * @param input - The contact typed.
 * @param choice - The shopper's language and market.
 * @returns Whether the checkout was saved.
 * @throws CartError `NOT_FOUND` for a store that is not public.
 * @see applyCartCheckoutOrder - closes it when the cart becomes an order.
 */
export async function saveCartCheckoutContact(
  deps: CartCheckoutDependencies,
  storeId: string,
  cartToken: string,
  input: CartCheckoutContactInput,
  choice: ShopperChoice = {},
): Promise<boolean> {
  const contact = readCheckoutContact(input);
  if ((!contact.email && !contact.phone) || !isStoreIdShaped(storeId)) return false;
  const cart = await runInTenantContext(deps.database, { storeId }, (tx) =>
    findCartByToken(tx, cartToken),
  );
  if (!cart) return false;
  const priced = await describeCart(deps, storeId, cart, choice);
  if (priced.lines.length === 0) return false;
  const facts = {
    ...contact,
    locale: choice.locale === 'en' ? ('en' as const) : ('ar' as const),
    market: choice.market ?? null,
    currency: priced.subtotal.currency,
    subtotal: priced.subtotal.amountMinor,
    itemCount: priced.itemCount,
    contactUpdatedAt: new Date(),
  };
  return runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [known] = await tx
      .select({ id: cartCheckouts.id, orderId: cartCheckouts.orderId })
      .from(cartCheckouts)
      .where(eq(cartCheckouts.cartId, cart.id));
    if (known) {
      if (known.orderId) return false;
      await tx.update(cartCheckouts).set(facts).where(eq(cartCheckouts.id, known.id));
      return true;
    }
    const id = randomUUID();
    await tx.insert(cartCheckouts).values({
      id,
      storeId,
      cartId: cart.id,
      number: await reserveCheckoutNumber(tx, storeId),
      recoveryTokenHash: hashCartToken(createCartRecoveryToken(deps.recoveryKey, id)),
      ...facts,
    });
    return true;
  });
}

/**
 * Closes the checkout of a cart that became an order, in the order's transaction: the order
 * is kept on it, and it counts as recovered when its reminder went first.
 *
 * @param tx - The order's transaction, in the store's context.
 * @param cartToken - The cart's token.
 * @param order - The order's id, number and total.
 * @param order.id - Its id.
 * @param order.number - Its number.
 * @param order.total - Its total (minor units).
 * @returns Whether a checkout was closed.
 * @see saveCartCheckoutContact - opens it.
 */
export async function applyCartCheckoutOrder(
  tx: TenantTransaction,
  cartToken: string,
  order: { readonly id: string; readonly number: number; readonly total: number },
): Promise<boolean> {
  if (!isCartTokenShaped(cartToken)) return false;
  const [cart] = await tx
    .select({ id: carts.id })
    .from(carts)
    .where(eq(carts.tokenHash, hashCartToken(cartToken)));
  if (!cart) return false;
  const closed = await tx
    .update(cartCheckouts)
    .set({
      orderId: order.id,
      orderNumber: order.number,
      orderTotal: order.total,
      orderedAt: new Date(),
      recovered: sql`${cartCheckouts.reminderSentAt} is not null`,
    })
    .where(and(eq(cartCheckouts.cartId, cart.id), isNull(cartCheckouts.orderId)))
    .returning({ id: cartCheckouts.id });
  return closed.length > 0;
}

/**
 * Lists the checkouts due their reminder across stores: a contact, no order, no reminder,
 * the store's delay passed, its recovery on, and the contact not opted out (a database
 * function; ids only). At most 200 at a time.
 *
 * @param client - The database client (app role).
 * @returns The stores and checkouts.
 * @see requestCartReminder - sends each.
 */
export async function listDueCartReminders(
  client: DatabaseClient,
): Promise<{ readonly storeId: string; readonly checkoutId: string }[]> {
  const rows = await client.db.execute<{ store_id: string; checkout_id: string }>(
    sql`select store_id, checkout_id from list_due_cart_reminders()`,
  );
  return rows.map((row) => ({ storeId: row.store_id, checkoutId: row.checkout_id }));
}

/**
 * Takes a checkout's one reminder: marks it sent and records `checkout.abandoned` for the
 * worker's consumer, in the store's transaction. A checkout already reminded, ordered or
 * whose cart is gone is left as it is.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @returns Whether the reminder was taken.
 * @see listDueCartReminders - the automatic ones.
 */
export async function requestCartReminder(
  client: DatabaseClient,
  storeId: string,
  checkoutId: string,
): Promise<boolean> {
  return runInTenantContext(client, { storeId }, async (tx) => {
    const taken = await tx
      .update(cartCheckouts)
      .set({ reminderSentAt: new Date() })
      .where(
        and(
          eq(cartCheckouts.id, checkoutId),
          isNull(cartCheckouts.reminderSentAt),
          isNull(cartCheckouts.orderId),
          sql`${cartCheckouts.cartId} is not null`,
        ),
      )
      .returning({ id: cartCheckouts.id });
    if (taken.length === 0) return false;
    await recordOutboxEvent(tx, storeId, { kind: CART_REMINDER_EVENT, payload: { checkoutId } });
    return true;
  });
}

/**
 * Sends the reminders due now, each in its own store's context; one failing leaves the others.
 *
 * @param client - The database client.
 * @returns How many were taken.
 * @see startCartReminderChecker - runs it every minute in the worker.
 */
export async function requestDueCartReminders(client: DatabaseClient): Promise<number> {
  let taken = 0;
  for (const due of await listDueCartReminders(client)) {
    if (await requestCartReminder(client, due.storeId, due.checkoutId)) taken += 1;
  }
  return taken;
}

/**
 * Runs `requestDueCartReminders` now and then every minute until stopped; a failed run is
 * logged and the next one tries again. Stopping waits for a run in progress.
 *
 * @param client - The database client.
 * @param log - Where a failure is reported.
 * @param intervalMs - How often (a minute by default).
 * @returns A function that stops it.
 * @see requestDueCartReminders - one run.
 */
export function startCartReminderChecker(
  client: DatabaseClient,
  log: (message: string) => void,
  intervalMs = 60_000,
): () => Promise<void> {
  return startRepeatingPass(() => requestDueCartReminders(client), {
    label: 'cart reminders',
    log,
    intervalMs,
  });
}

/**
 * Reads a checkout's reminder for the worker: the contact, the language, the link's token and
 * the cart priced again; `null` when it was ordered meanwhile, its cart is gone or empty, or
 * the shopper stopped the reminders.
 *
 * @param deps - The store's reads and the recovery key.
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @returns The reminder, or `null` (nothing to send).
 * @throws CartError `NOT_FOUND` for a store that is not public.
 */
export async function readCartReminder(
  deps: CartCheckoutDependencies,
  storeId: string,
  checkoutId: string,
): Promise<CartReminder | null> {
  const found = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [row] = await tx
      .select({ checkout: cartCheckouts, cart: carts })
      .from(cartCheckouts)
      .innerJoin(carts, eq(carts.id, cartCheckouts.cartId))
      .where(
        and(
          eq(cartCheckouts.id, checkoutId),
          isNull(cartCheckouts.orderId),
          gt(carts.expiresAt, new Date()),
        ),
      );
    if (!row) return null;
    const stopped = await tx
      .select({ hash: cartReminderOptOuts.contactHash })
      .from(cartReminderOptOuts)
      .where(inArray(cartReminderOptOuts.contactHash, listCheckoutContactHashes(row.checkout)));
    return stopped.length > 0 ? null : row;
  });
  if (!found) return null;
  const { checkout } = found;
  const cart = await describeCart(deps, storeId, found.cart, {
    locale: checkout.locale,
    ...(checkout.market ? { market: checkout.market } : {}),
  });
  if (cart.lines.length === 0) return null;
  return {
    number: checkout.number,
    email: checkout.email,
    phone: checkout.phone,
    firstName: checkout.firstName,
    locale: checkout.locale,
    recoveryToken: createCartRecoveryToken(deps.recoveryKey, checkout.id),
    cart,
  };
}

/**
 * Keeps the channel a checkout's reminder reached (screen 63's "how we reached them").
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @param channel - `email` or `whatsapp`.
 * @returns Resolves once kept.
 */
export async function saveCartReminderChannel(
  client: DatabaseClient,
  storeId: string,
  checkoutId: string,
  channel: 'email' | 'whatsapp',
): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .update(cartCheckouts)
      .set({ reminderChannel: channel })
      .where(and(eq(cartCheckouts.id, checkoutId), isNull(cartCheckouts.reminderChannel))),
  );
}

/**
 * Finds the open checkout a reminder link names.
 *
 * @param tx - The store's transaction.
 * @param token - The link's token.
 * @returns The checkout, or `null` for a malformed or unknown token.
 */
async function findCheckoutByRecoveryToken(
  tx: TenantTransaction,
  token: string,
): Promise<typeof cartCheckouts.$inferSelect | null> {
  if (!isCartTokenShaped(token)) return null;
  const [row] = await tx
    .select()
    .from(cartCheckouts)
    .where(eq(cartCheckouts.recoveryTokenHash, hashCartToken(token)));
  return row ?? null;
}

/**
 * Brings back the cart a reminder link names, for the browser that opens it: the cart gets a
 * new token (the old one stops working) and 30 more days. A checkout already ordered, or
 * whose cart is gone, brings nothing back.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The link's token.
 * @returns The cart's new token and its item count, or `null`.
 * @see createCartRecoveryToken - the link's token.
 */
export async function restoreCartFromReminder(
  client: DatabaseClient,
  storeId: string,
  token: string,
): Promise<RestoredCart | null> {
  if (!isStoreIdShaped(storeId)) return null;
  return runInTenantContext(client, { storeId }, async (tx) => {
    const checkout = await findCheckoutByRecoveryToken(tx, token);
    if (!checkout?.cartId || checkout.orderId) return null;
    const cartToken = createCartToken();
    const restored = await tx
      .update(carts)
      .set({
        tokenHash: hashCartToken(cartToken),
        expiresAt: calculateCartExpiry(),
        updatedAt: new Date(),
      })
      .where(and(eq(carts.id, checkout.cartId), gt(carts.expiresAt, new Date())))
      .returning({ id: carts.id });
    if (restored.length === 0) return null;
    if (!checkout.openedAt) {
      await tx
        .update(cartCheckouts)
        .set({ openedAt: new Date() })
        .where(eq(cartCheckouts.id, checkout.id));
    }
    const [count] = await tx
      .select({ units: sum(cartLines.quantity) })
      .from(cartLines)
      .where(eq(cartLines.cartId, checkout.cartId));
    return { cartToken, itemCount: Number(count?.units ?? 0) };
  });
}

/**
 * Stops the cart reminders of the email and phone a reminder link was sent to, in its store
 * for good.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The link's token.
 * @returns Whether the link named a checkout (an unknown one stops nothing).
 */
export async function applyCartReminderOptOut(
  client: DatabaseClient,
  storeId: string,
  token: string,
): Promise<boolean> {
  if (!isStoreIdShaped(storeId)) return false;
  return runInTenantContext(client, { storeId }, async (tx) => {
    const checkout = await findCheckoutByRecoveryToken(tx, token);
    if (!checkout) return false;
    await tx
      .insert(cartReminderOptOuts)
      .values(listCheckoutContactHashes(checkout).map((contactHash) => ({ storeId, contactHash })))
      .onConflictDoNothing();
    return true;
  });
}
