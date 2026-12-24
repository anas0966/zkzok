// The shop and orders the orders tests use (P4-05, P4-06): a store selling a counted shirt and
// an uncounted gift card, shipping in Jordan with cash on delivery, taking transfers, with
// 16% GST included; a WhatsApp channel that keeps its messages; and helpers to fill carts
// and build orders.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import { addCartLine } from '../src/modules/cart/index.ts';
import { CustomerError } from '../src/modules/customers/index.ts';
import { saveStorePaymentSettings, saveStoreTaxRegion } from '../src/modules/checkout/index.ts';
import { inventoryLevels } from '../src/modules/inventory/index.ts';
import type {
  NotificationChannel,
  NotificationMessage,
} from '../src/modules/notifications/index.ts';
import {
  OrderError,
  confirmOrderManually,
  createOrder,
  type OrderDependencies,
  type PlaceOrderInput,
  type StoreOrder,
} from '../src/modules/orders/index.ts';
import { saveShippingZone, updateShippingZoneCod } from '../src/modules/shipping/index.ts';
import { createInventoryAccount, createStockedShopProducts } from './inventory-harness.ts';
import { imgproxy } from './media-harness.ts';
import { client } from './store-harness.ts';

/** Messages the fake WhatsApp channel received. */
export const sent: NotificationMessage[] = [];

/** A WhatsApp channel that keeps what it is given. */
const whatsapp: NotificationChannel = {
  name: 'whatsapp',
  send: (message) => {
    sent.push(message);
    return Promise.resolve({ providerMessageId: `wa-${String(sent.length)}` });
  },
};

/** A Jordanian number's mask. */
export const PHONE_MASK: unknown = expect.stringMatching(/^\+962/u);

export const IBAN = 'JO94CBJO0010000000000131000302';

export const ORDER_DEPS: OrderDependencies = {
  database: client,
  urls: imgproxy,
  cipher: createLocalFieldCipher(Buffer.alloc(32, 3)),
  channels: [whatsapp],
  codeKey: Buffer.alloc(32, 5),
  trackingKey: Buffer.alloc(32, 6),
};

/**
 * Runs a call and returns the refusal's code and field.
 *
 * @param work - The call.
 * @returns The code and field.
 */
export async function catchOrderError(
  work: Promise<unknown>,
): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof OrderError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected an OrderError');
}

/**
 * Runs a customers call and returns the refusal's code and field (P4-08).
 *
 * @param work - The call.
 * @returns The code and field.
 */
export async function catchCustomerError(
  work: Promise<unknown>,
): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CustomerError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a CustomerError');
}

/**
 * Reads the code last sent.
 *
 * @returns The code.
 */
export function readLastCode(): string {
  return sent.at(-1)?.whatsappTemplate?.code ?? '';
}

/**
 * A store selling a shirt (25 JOD, 3 in stock) and a gift card (5 JOD, not counted), shipping
 * in Jordan (Standard 3 JOD, cash on delivery for 2 JOD), taking transfers, 16% GST included.
 *
 * @returns The store and its variants.
 */
export async function createOrderShop(): Promise<OrderShop> {
  const account = await createInventoryAccount();
  const { owner, accountId, storeA: storeId, warehouseId } = account;
  const { shirt: shirtId, card } = await createStockedShopProducts(account, 3);
  const zone = await saveShippingZone(client, owner, storeId, null, {
    name: 'Jordan',
    countries: ['JO'],
    rates: [{ name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 }],
  });
  await updateShippingZoneCod(client, owner, storeId, zone.id, { codEnabled: true, codFee: 2_000 });
  await saveStorePaymentSettings(ORDER_DEPS, owner, storeId, {
    codEnabled: true,
    bankTransfer: { enabled: true, bankName: 'Arab Bank', accountHolder: 'UT', iban: IBAN },
  });
  await saveStoreTaxRegion(client, owner, storeId, null, {
    country: 'JO',
    taxName: 'GST',
    rateBasisPoints: 1600,
    registrationNumber: 'JO 1234 5678',
  });
  return {
    owner,
    accountId,
    storeId,
    warehouseId,
    shirt: shirtId,
    card,
    rateId: zone.rates[0]?.id ?? '',
  };
}

/** The orders tests' shop. */
export interface OrderShop {
  readonly owner: string;
  readonly accountId: string;
  readonly storeId: string;
  readonly warehouseId: string;
  readonly shirt: string;
  readonly card: string;
  readonly rateId: string;
}

/**
 * Fills a cart in a shop.
 *
 * @param shop - The shop.
 * @param lines - Variants and units.
 * @returns The cart's token.
 */
export async function fillShopCart(
  shop: OrderShop,
  lines: readonly [string, number][],
): Promise<string> {
  let token: string | null = null;
  for (const [variantId, quantity] of lines) {
    const added = await addCartLine(ORDER_DEPS, shop.storeId, token, { variantId, quantity });
    token = added.token ?? token;
  }
  return token ?? '';
}

/**
 * Builds an order's input for a shop, with a phone of its own (so the code limits never
 * meet), changed per test.
 *
 * @param shop - The shop.
 * @param change - What the test changes.
 * @returns The input.
 */
export function buildShopOrderInput(
  shop: OrderShop,
  change: Partial<PlaceOrderInput> = {},
): PlaceOrderInput {
  return {
    idempotencyKey: `key-${crypto.randomUUID()}`,
    email: 'ahmad@example.com',
    phone: `+96279${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`,
    firstName: 'Ahmad',
    lastName: 'Saleh',
    address1: 'Rainbow St 12',
    city: 'Amman',
    region: 'JO-AM',
    country: 'JO',
    rateId: shop.rateId,
    paymentMethod: 'cod',
    ...change,
  };
}

/**
 * Reads the shirt's stock in a shop: on hand and reserved, over its locations.
 *
 * @param shop - The shop.
 * @returns The units.
 */
export async function readShopShirtLevel(
  shop: OrderShop,
): Promise<{ onHand: number; reserved: number }> {
  const rows = await runInTenantContext(
    client,
    { storeId: shop.storeId, accountId: shop.accountId },
    (tx) =>
      tx
        .select({ onHand: inventoryLevels.onHand, reserved: inventoryLevels.reserved })
        .from(inventoryLevels)
        .where(eq(inventoryLevels.variantId, shop.shirt)),
  );
  return rows.reduce(
    (total, row) => ({
      onHand: total.onHand + row.onHand,
      reserved: total.reserved + row.reserved,
    }),
    { onHand: 0, reserved: 0 },
  );
}

/**
 * Reads the shirt's reserved units in a shop.
 *
 * @param shop - The shop.
 * @returns The reserved units.
 * @see readShopShirtLevel - on hand too.
 */
export async function readShopShirtReserved(shop: OrderShop): Promise<number> {
  return (await readShopShirtLevel(shop)).reserved;
}

/**
 * Places an order in a shop and confirms it by hand, as its owner.
 *
 * @param shop - The shop.
 * @param lines - Variants and units.
 * @param change - What the order changes.
 * @returns The confirmed order.
 */
export async function placeShopConfirmedOrder(
  shop: OrderShop,
  lines: readonly [string, number][],
  change: Partial<PlaceOrderInput> = {},
): Promise<StoreOrder> {
  const token = await fillShopCart(shop, lines);
  const placed = await createOrder(
    ORDER_DEPS,
    shop.storeId,
    token,
    buildShopOrderInput(shop, change),
  );
  return confirmOrderManually(client, readShopOwner(shop), shop.storeId, placed.orderId);
}

/**
 * The shop's owner, as a member acting on orders.
 *
 * @param shop - The shop.
 * @returns The owner.
 */
export function readShopOwner(shop: OrderShop): { userId: string; name: string } {
  return { userId: shop.owner, name: 'Ahmad Odeh' };
}

/**
 * Finds an order's line by its variant.
 *
 * @param order - The order.
 * @param variantId - The variant.
 * @returns The line's id.
 */
export function readOrderLineId(order: StoreOrder, variantId: string): string {
  return order.lines.find((line) => line.variantId === variantId)?.id ?? '';
}
