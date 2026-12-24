/**
 * The store's started checkouts in the admin (P4-10b; screen 63): the list with each one's
 * recovery, the 30 days' figures against the 30 before, a reminder sent by hand, and the
 * store's recovery settings (on or off, the delay). Reading needs "orders: view", sending
 * "orders: edit", the settings "settings: edit".
 * @module cart
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, count, desc, eq, gte, isNotNull, isNull, lt, or, sql, sum } from 'drizzle-orm';
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import {
  resolveStoreAreaScope,
  type PermissionArea,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import { requestCartReminder } from './checkouts.ts';
import { CartError } from './errors.ts';
import { cartCheckouts, carts, storeCartRecovery } from './schema.ts';

/** How many checkouts a page of screen 63 shows. */
export const CART_CHECKOUT_PAGE_SIZE = 25;

/** The delays a store may wait before the reminder, in hours. */
export const CART_REMINDER_DELAYS = [1, 6, 24] as const;

/** Where a checkout's recovery stands (screen 63's last column). */
export type CartCheckoutRecovery = 'notSent' | 'sent' | 'opened' | 'recovered';

/** A started checkout as the admin shows it. */
export interface StoreCartCheckout {
  readonly id: string;
  readonly number: number;
  readonly createdAt: Date;
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string | null;
  readonly phone: string | null;
  /** The channel it was reached by, or the one it would be: WhatsApp for a phone. */
  readonly channel: 'email' | 'whatsapp';
  readonly subtotal: { readonly amountMinor: number; readonly currency: string };
  readonly itemCount: number;
  readonly recovery: CartCheckoutRecovery;
  readonly reminderSentAt: Date | null;
  readonly orderId: string | null;
  readonly orderNumber: number | null;
  /** Whether a reminder can be sent by hand now: none yet, no order, the cart still there. */
  readonly canSend: boolean;
}

/** A page of the store's checkouts. */
export interface StoreCartCheckoutPage {
  readonly items: readonly StoreCartCheckout[];
  readonly page: number;
  readonly pageCount: number;
}

/** A period's figures (screen 63's cards). */
export interface CartRecoveryPeriod {
  /** Checkouts left with a contact (those ordered before any reminder are not). */
  readonly abandoned: number;
  readonly recovered: number;
  /** What the recovered orders came to, in the store's currency. */
  readonly recoveredSales: number;
}

/** The 30 days' figures and the 30 before, and the channel that recovered most. */
export interface CartRecoverySummary {
  readonly current: CartRecoveryPeriod;
  readonly previous: CartRecoveryPeriod;
  readonly currency: string;
  readonly bestChannel: 'email' | 'whatsapp' | null;
  readonly bestChannelRecovered: number;
}

/** A store's cart recovery settings. */
export interface StoreCartRecoverySettings {
  readonly enabled: boolean;
  readonly delayHours: number;
}

/** The settings' input. */
const RECOVERY_INPUT = z.object({
  enabled: z.boolean(),
  delayHours: z.union(CART_REMINDER_DELAYS.map((hours) => z.literal(hours))),
});

/**
 * Opens the store's context for an area's right, or refuses.
 *
 * @param client - The database client.
 * @param userId - Who asks.
 * @param storeId - The store.
 * @param area - The area.
 * @param required - View or edit.
 * @returns The scope.
 * @throws CartError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requireCartArea(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  area: PermissionArea,
  required: RequiredAccess,
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, area, required);
  if (typeof scope === 'string') throw new CartError(scope);
  return scope;
}

/** A checkout that counts as abandoned: not ordered before its reminder. */
const ABANDONED = or(isNull(cartCheckouts.orderId), eq(cartCheckouts.recovered, true));

/**
 * Describes a checkout row for the admin.
 *
 * @param row - The checkout, and whether its cart is still there.
 * @returns The checkout.
 */
function describeStoreCartCheckout(
  row: typeof cartCheckouts.$inferSelect & { readonly cartLive: boolean },
): StoreCartCheckout {
  const recovery: CartCheckoutRecovery = row.recovered
    ? 'recovered'
    : row.openedAt
      ? 'opened'
      : row.reminderSentAt
        ? 'sent'
        : 'notSent';
  return {
    id: row.id,
    number: row.number,
    createdAt: row.createdAt,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    channel:
      row.reminderChannel === 'email' || row.reminderChannel === 'whatsapp'
        ? row.reminderChannel
        : row.phone
          ? 'whatsapp'
          : 'email',
    subtotal: { amountMinor: row.subtotal, currency: row.currency },
    itemCount: row.itemCount,
    recovery,
    reminderSentAt: row.reminderSentAt,
    orderId: row.orderId,
    orderNumber: row.orderNumber,
    canSend: row.reminderSentAt === null && row.orderId === null && row.cartLive,
  };
}

/**
 * Lists a page of the store's started checkouts, newest first (screen 63). A role whose
 * limits hide customers' contact gets no email or phone.
 *
 * @param client - The database client.
 * @param userId - Who asks (orders: view).
 * @param storeId - The store.
 * @param page - The page, from 1.
 * @returns The page.
 * @throws CartError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function listStoreCartCheckouts(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  page = 1,
): Promise<StoreCartCheckoutPage> {
  const scope = await requireCartArea(client, userId, storeId, 'orders', 'view');
  const wanted = Number.isInteger(page) && page > 0 ? page : 1;
  return runInTenantContext(client, scope.context, async (tx) => {
    const where = and(eq(cartCheckouts.storeId, storeId), ABANDONED);
    const [tally] = await tx.select({ total: count() }).from(cartCheckouts).where(where);
    const rows = await tx
      .select({
        checkout: cartCheckouts,
        cartLive: sql<boolean>`coalesce(${carts.expiresAt} > now(), false)`,
      })
      .from(cartCheckouts)
      .leftJoin(carts, eq(carts.id, cartCheckouts.cartId))
      .where(where)
      .orderBy(desc(cartCheckouts.createdAt), desc(cartCheckouts.number))
      .limit(CART_CHECKOUT_PAGE_SIZE)
      .offset((wanted - 1) * CART_CHECKOUT_PAGE_SIZE);
    // A role that hides customers' contact sees names only.
    const hidden = scope.access.limits.hideCustomerContact;
    return {
      items: rows.map((row) =>
        describeStoreCartCheckout({
          ...row.checkout,
          ...(hidden ? { email: null, phone: null } : {}),
          cartLive: row.cartLive,
        }),
      ),
      page: wanted,
      pageCount: Math.max(1, Math.ceil((tally?.total ?? 0) / CART_CHECKOUT_PAGE_SIZE)),
    };
  });
}

/**
 * Sums the store's checkouts started between two dates: left, recovered, and the recovered
 * orders' totals in the store's currency.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param from - From (inclusive).
 * @param before - Before (exclusive).
 * @param currency - The store's currency.
 * @returns The period's figures.
 */
async function sumCartRecoveryPeriod(
  tx: TenantTransaction,
  storeId: string,
  from: Date,
  before: Date,
  currency: string,
): Promise<CartRecoveryPeriod> {
  const [row] = await tx
    .select({
      abandoned: count(),
      recovered: sql<number>`count(*) filter (where ${cartCheckouts.recovered})`.mapWith(Number),
      recoveredSales: sum(
        sql`case when ${cartCheckouts.recovered} and ${cartCheckouts.currency} = ${currency} then ${cartCheckouts.orderTotal} end`,
      ).mapWith(Number),
    })
    .from(cartCheckouts)
    .where(
      and(
        eq(cartCheckouts.storeId, storeId),
        gte(cartCheckouts.createdAt, from),
        lt(cartCheckouts.createdAt, before),
        ABANDONED,
      ),
    );
  return {
    abandoned: row?.abandoned ?? 0,
    recovered: row?.recovered ?? 0,
    recoveredSales: row?.recoveredSales ?? 0,
  };
}

/**
 * Sums the store's cart recovery over the last 30 days and the 30 before (screen 63's cards),
 * and finds the channel whose reminders recovered most in the last 30.
 *
 * @param client - The database client.
 * @param userId - Who asks (orders: view).
 * @param storeId - The store.
 * @param now - The time to count back from (tests pass one).
 * @returns The figures.
 * @throws CartError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function sumStoreCartRecovery(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  now: Date = new Date(),
): Promise<CartRecoverySummary> {
  const scope = await requireCartArea(client, userId, storeId, 'orders', 'view');
  const currency = scope.store.defaultCurrency ?? 'JOD';
  const day = 86_400_000;
  const monthAgo = new Date(now.getTime() - 30 * day);
  const twoMonthsAgo = new Date(now.getTime() - 60 * day);
  return runInTenantContext(client, scope.context, async (tx) => {
    const current = await sumCartRecoveryPeriod(tx, storeId, monthAgo, now, currency);
    const previous = await sumCartRecoveryPeriod(tx, storeId, twoMonthsAgo, monthAgo, currency);
    const channels = await tx
      .select({ channel: cartCheckouts.reminderChannel, recovered: count() })
      .from(cartCheckouts)
      .where(
        and(
          eq(cartCheckouts.storeId, storeId),
          eq(cartCheckouts.recovered, true),
          isNotNull(cartCheckouts.reminderChannel),
          gte(cartCheckouts.createdAt, monthAgo),
        ),
      )
      .groupBy(cartCheckouts.reminderChannel)
      .orderBy(desc(count()), cartCheckouts.reminderChannel);
    const [best] = channels;
    return {
      current,
      previous,
      currency,
      bestChannel: best?.channel === 'email' || best?.channel === 'whatsapp' ? best.channel : null,
      bestChannelRecovered: best?.recovered ?? 0,
    };
  });
}

/**
 * Sends a checkout's reminder by hand now (screen 63's "Send"), once: the worker sends it as
 * the automatic one.
 *
 * @param client - The database client.
 * @param userId - Who sends (orders: edit).
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @returns The checkout, reminded.
 * @throws CartError `NOT_FOUND` (also for one already reminded, ordered or whose cart is
 *   gone), `FORBIDDEN`, `ARCHIVED`.
 * @see requestCartReminder - the same reminder as the worker's.
 */
export async function sendCartReminderByHand(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  checkoutId: string,
): Promise<StoreCartCheckout> {
  const scope = await requireCartArea(client, userId, storeId, 'orders', 'edit');
  if (!z.uuid().safeParse(checkoutId).success) throw new CartError('NOT_FOUND');
  const live = await runInTenantContext(client, scope.context, async (tx) => {
    const [found] = await tx
      .select({ id: cartCheckouts.id })
      .from(cartCheckouts)
      .innerJoin(carts, eq(carts.id, cartCheckouts.cartId))
      .where(and(eq(cartCheckouts.id, checkoutId), sql`${carts.expiresAt} > now()`));
    return Boolean(found);
  });
  if (!live || !(await requestCartReminder(client, storeId, checkoutId))) {
    throw new CartError('NOT_FOUND');
  }
  return runInTenantContext(client, scope.context, async (tx) => {
    const [row] = await tx.select().from(cartCheckouts).where(eq(cartCheckouts.id, checkoutId));
    if (!row) throw new CartError('NOT_FOUND');
    return describeStoreCartCheckout({ ...row, cartLive: true });
  });
}

/**
 * Reads the store's cart recovery settings: on, one hour, until changed.
 *
 * @param client - The database client.
 * @param userId - Who asks (orders: view).
 * @param storeId - The store.
 * @returns The settings.
 * @throws CartError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function readStoreCartRecovery(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreCartRecoverySettings> {
  const scope = await requireCartArea(client, userId, storeId, 'orders', 'view');
  const [row] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .select({ enabled: storeCartRecovery.enabled, delayHours: storeCartRecovery.delayHours })
      .from(storeCartRecovery)
      .where(eq(storeCartRecovery.storeId, storeId)),
  );
  return row ?? { enabled: true, delayHours: 1 };
}

/**
 * Saves the store's cart recovery settings (screen 63's "Recovery settings").
 *
 * @param client - The database client.
 * @param userId - Who saves (settings: edit).
 * @param storeId - The store.
 * @param input - On or off, and the delay (1, 6 or 24 hours).
 * @returns The settings saved.
 * @throws CartError `VALIDATION` naming the field, `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function saveStoreCartRecovery(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: unknown,
): Promise<StoreCartRecoverySettings> {
  const scope = await requireCartArea(client, userId, storeId, 'settings', 'edit');
  const settings = parseServiceInput(
    RECOVERY_INPUT,
    input,
    (field) => new CartError('VALIDATION', field),
  );
  await runInTenantContext(client, scope.context, (tx) =>
    tx
      .insert(storeCartRecovery)
      .values({ storeId, ...settings })
      .onConflictDoUpdate({
        target: storeCartRecovery.storeId,
        set: { ...settings, updatedAt: new Date() },
      }),
  );
  return settings;
}
