/**
 * The cart's services (P4-04, ADR-0027): a shopper's cart in a store, found by its token's
 * fingerprint only, created by its first line. Lines are written in the store's context;
 * their products and prices are read in the public context, so only what is on sale shows,
 * priced in the shopper's market on every read. The checkout's routes (`/checkout/v1`) call
 * these for the Worker; nothing here trusts an amount from the browser.
 * @module cart
 */
import { runInTenantContext, type TenantTransaction } from '@zkzok/db';
import { and, asc, count, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { readShopperCheckoutSettings } from '../checkout/index.ts';
import {
  listOnlineStoreVariants,
  type OnlineStoreDependencies,
  type ShopperChoice,
  type StorefrontCartVariants,
} from '../online-store/index.ts';
import {
  listAvailableShippingRates,
  readCheckoutShippingZones,
  selectShippingZone,
} from '../shipping/index.ts';
import { CartError } from './errors.ts';
import {
  CART_LIFETIME_DAYS,
  MAX_CART_LINES,
  MAX_CART_NOTE_LENGTH,
  MAX_LINE_QUANTITY,
  calculateFreeShippingProgress,
  calculateLineQuantity,
  createCartToken,
  hashCartToken,
  isCartTokenShaped,
  calculateCartPrices,
  type CartMoney,
  type PricedCartLine,
} from './rules.ts';
import { cartLines, carts } from './schema.ts';

/** A cart priced for the shopper. */
export interface PricedCart {
  readonly lines: readonly PricedCartLine[];
  /** The units counted. */
  readonly itemCount: number;
  /** In the shopper's market's currency. */
  readonly subtotal: CartMoney;
  /**
   * The store's own currency: shipping and checkout amounts are in it, so a market paying in
   * another cannot check out yet (P4-05, owner's decision).
   */
  readonly storeCurrency: string;
  readonly note: string | null;
  /** Whether the checkout asks for an order note (P4-03b). */
  readonly noteEnabled: boolean;
  /** How far the cart is from free shipping in the market's country, if the store has it. */
  readonly freeShipping: {
    readonly thresholdMinor: number;
    readonly remainingMinor: number;
  } | null;
}

/** What adding a line did: the units added (down to what is on sale), and a new token. */
export interface CartLineAdded {
  /** The new cart's token, given once; `null` when the cart already existed. */
  readonly token: string | null;
  readonly added: {
    readonly variantId: string;
    readonly quantity: number;
    readonly adjusted: boolean;
  };
  readonly cart: PricedCart;
}

/** A shipping estimate: the rates the cart may use there, in the store's currency. */
export interface CartShippingEstimate {
  /** Whether the store ships to that address at all. */
  readonly shipsThere: boolean;
  readonly rates: readonly {
    readonly name: string;
    readonly minDays: number | null;
    readonly maxDays: number | null;
    readonly price: CartMoney;
    readonly codAllowed: boolean;
  }[];
}

/** A line to add. */
const LINE_INPUT = z.object({
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
});

/** A destination to estimate shipping for. */
const DESTINATION_INPUT = z.object({
  country: z.string().regex(/^[A-Z]{2}$/u),
  region: z
    .string()
    .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/u)
    .nullable(),
});

export type CartRow = typeof carts.$inferSelect;

/**
 * Reads an input or refuses naming the field.
 *
 * @param schema - The input's schema.
 * @param input - The input.
 * @returns The parsed input.
 * @throws CartError `VALIDATION` naming the field.
 */
function parseCartInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  return parseServiceInput(schema, input, (field) => new CartError('VALIDATION', field));
}

/**
 * The date a cart changed now expires.
 *
 * @returns 30 days from now.
 */
export function calculateCartExpiry(): Date {
  return new Date(Date.now() + CART_LIFETIME_DAYS * 86_400_000);
}

/**
 * Finds a live cart by its token, in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @param token - The token sent, if any.
 * @returns The cart, or `null` for no token, a malformed one, an unknown or expired cart.
 */
export async function findCartByToken(
  tx: TenantTransaction,
  token: string | null,
): Promise<CartRow | null> {
  if (!token || !isCartTokenShaped(token)) return null;
  const [cart] = await tx
    .select()
    .from(carts)
    .where(and(eq(carts.tokenHash, hashCartToken(token)), gt(carts.expiresAt, new Date())));
  return cart ?? null;
}

/**
 * Reads the variants of some lines in the shopper's language and market, or refuses for a
 * store that is not public.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param variantIds - The variants.
 * @param choice - Language and market.
 * @returns The market and the variants on sale.
 * @throws CartError `NOT_FOUND`.
 */
async function requireCartVariants(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  variantIds: readonly string[],
  choice: ShopperChoice,
): Promise<StorefrontCartVariants> {
  const found = await listOnlineStoreVariants(dependencies, storeId, variantIds, choice).catch(
    (error: unknown) => {
      if (error instanceof Error && 'field' in error && error.field === 'storeId') return null;
      throw error;
    },
  );
  if (!found) throw new CartError('NOT_FOUND');
  return found;
}

/**
 * Prices a cart's lines for the shopper, and drops the lines whose variant is no longer on
 * sale.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param cart - The cart, or `null` for an empty one.
 * @param choice - Language and market.
 * @returns The priced cart.
 * @throws CartError `NOT_FOUND` for a store that is not public.
 * @see calculateCartPrices - the pricing.
 */
export async function describeCart(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  cart: CartRow | null,
  choice: ShopperChoice,
): Promise<PricedCart> {
  const lines = cart
    ? await runInTenantContext(dependencies.database, { storeId }, (tx) =>
        tx
          .select({ variantId: cartLines.variantId, quantity: cartLines.quantity })
          .from(cartLines)
          .where(eq(cartLines.cartId, cart.id))
          .orderBy(asc(cartLines.addedAt), asc(cartLines.variantId)),
      )
    : [];
  const found = await requireCartVariants(
    dependencies,
    storeId,
    lines.map((line) => line.variantId),
    choice,
  );
  const priced = calculateCartPrices(lines, found.variants, found.market.currency);
  if (cart && priced.missingVariantIds.length > 0) {
    await runInTenantContext(dependencies.database, { storeId }, async (tx) => {
      for (const variantId of priced.missingVariantIds) {
        await tx
          .delete(cartLines)
          .where(and(eq(cartLines.cartId, cart.id), eq(cartLines.variantId, variantId)));
      }
    });
  }
  const [settings, zones] = await Promise.all([
    readShopperCheckoutSettings(dependencies.database, storeId),
    readCheckoutShippingZones(dependencies.database, storeId),
  ]);
  return {
    lines: priced.lines,
    itemCount: priced.itemCount,
    subtotal: priced.subtotal,
    storeCurrency: found.storeCurrency,
    note: settings.orderNotes ? (cart?.note ?? null) : null,
    noteEnabled: settings.orderNotes,
    freeShipping: calculateFreeShippingProgress({
      zones,
      country: found.market.country,
      subtotalMinor: priced.subtotal.amountMinor,
      marketCurrency: found.market.currency,
      storeCurrency: found.storeCurrency,
    }),
  };
}

/**
 * Reads a shopper's cart priced in their market: an empty one without a token, or with one
 * that opens no live cart of this store.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param token - The cart's token, if any.
 * @param choice - Language and market.
 * @returns The priced cart.
 * @throws CartError `NOT_FOUND` for a store that is not public.
 */
export async function readCart(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  token: string | null,
  choice: ShopperChoice = {},
): Promise<PricedCart> {
  const cart = z.uuid().safeParse(storeId).success
    ? await runInTenantContext(dependencies.database, { storeId }, (tx) =>
        findCartByToken(tx, token),
      )
    : null;
  return describeCart(dependencies, storeId, cart, choice);
}

/**
 * Adds units of a variant on sale to the shopper's cart, creating the cart (and its token)
 * with its first line. The line's quantity stays within what is on sale and its limit; a cart
 * holds at most 50 lines.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param token - The cart's token, or `null` for a new cart.
 * @param input - The variant and the units to add.
 * @param choice - Language and market.
 * @returns The units added, the new token if any, and the priced cart.
 * @throws CartError `NOT_FOUND` (`variantId` for a variant not on sale), `OUT_OF_STOCK`,
 *   `LIMIT_REACHED`, `VALIDATION` naming the field.
 */
export async function addCartLine(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  token: string | null,
  input: { readonly variantId: string; readonly quantity: number },
  choice: ShopperChoice = {},
): Promise<CartLineAdded> {
  const line = parseCartInput(LINE_INPUT, input);
  const found = await requireCartVariants(dependencies, storeId, [line.variantId], choice);
  const [variant] = found.variants;
  if (!variant) throw new CartError('NOT_FOUND', 'variantId');
  if (!variant.available) throw new CartError('OUT_OF_STOCK', 'variantId');
  const result = await runInTenantContext(dependencies.database, { storeId }, async (tx) => {
    let cart = await findCartByToken(tx, token);
    let newToken: string | null = null;
    if (!cart) {
      newToken = createCartToken();
      const [created] = await tx
        .insert(carts)
        .values({ storeId, tokenHash: hashCartToken(newToken), expiresAt: calculateCartExpiry() })
        .returning();
      if (!created) throw new Error('The cart was not created.');
      cart = created;
    }
    const [existing] = await tx
      .select({ quantity: cartLines.quantity })
      .from(cartLines)
      .where(and(eq(cartLines.cartId, cart.id), eq(cartLines.variantId, line.variantId)));
    if (!existing) {
      const [lineCount] = await tx
        .select({ value: count() })
        .from(cartLines)
        .where(eq(cartLines.cartId, cart.id));
      if ((lineCount?.value ?? 0) >= MAX_CART_LINES) throw new CartError('LIMIT_REACHED');
    }
    const held = existing?.quantity ?? 0;
    const quantity = calculateLineQuantity(held + line.quantity, variant.availableUnits);
    if (quantity <= held) throw new CartError('OUT_OF_STOCK', 'variantId');
    await tx
      .insert(cartLines)
      .values({ cartId: cart.id, storeId, variantId: line.variantId, quantity })
      .onConflictDoUpdate({ target: [cartLines.cartId, cartLines.variantId], set: { quantity } });
    const [touched] = await tx
      .update(carts)
      .set({ updatedAt: new Date(), expiresAt: calculateCartExpiry() })
      .where(eq(carts.id, cart.id))
      .returning();
    return { cart: touched ?? cart, newToken, addedUnits: quantity - held };
  });
  return {
    token: result.newToken,
    added: {
      variantId: line.variantId,
      quantity: result.addedUnits,
      adjusted: result.addedUnits < line.quantity,
    },
    cart: await describeCart(dependencies, storeId, result.cart, choice),
  };
}

/**
 * Changes a line's quantity in the shopper's cart (0 removes it), within what is on sale.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param token - The cart's token.
 * @param variantId - The line's variant.
 * @param quantity - The new quantity, 0 to 99.
 * @param choice - Language and market.
 * @returns The priced cart.
 * @throws CartError `NOT_FOUND` (no such cart), `VALIDATION` naming the field.
 */
export async function updateCartLineQuantity(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  token: string,
  variantId: string,
  quantity: number,
  choice: ShopperChoice = {},
): Promise<PricedCart> {
  const parsed = parseCartInput(
    z.object({ variantId: z.uuid(), quantity: z.number().int().min(0).max(MAX_LINE_QUANTITY) }),
    { variantId, quantity },
  );
  const found =
    parsed.quantity > 0
      ? await requireCartVariants(dependencies, storeId, [parsed.variantId], choice)
      : null;
  const availableUnits = found?.variants[0]?.availableUnits ?? null;
  const kept = calculateLineQuantity(parsed.quantity, availableUnits);
  const cart = await runInTenantContext(dependencies.database, { storeId }, async (tx) => {
    const current = await findCartByToken(tx, token);
    if (!current) throw new CartError('NOT_FOUND');
    const where = and(eq(cartLines.cartId, current.id), eq(cartLines.variantId, parsed.variantId));
    if (kept === 0) await tx.delete(cartLines).where(where);
    else await tx.update(cartLines).set({ quantity: kept }).where(where);
    const [touched] = await tx
      .update(carts)
      .set({ updatedAt: new Date(), expiresAt: calculateCartExpiry() })
      .where(eq(carts.id, current.id))
      .returning();
    return touched ?? current;
  });
  return describeCart(dependencies, storeId, cart, choice);
}

/**
 * Saves the order note of the shopper's cart, while the checkout asks for one (P4-03b).
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param token - The cart's token.
 * @param note - The note, up to 500 characters; empty removes it.
 * @param choice - Language and market.
 * @returns The priced cart.
 * @throws CartError `NOT_FOUND` (no such cart), `VALIDATION` (`note`).
 */
export async function saveCartNote(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  token: string,
  note: string,
  choice: ShopperChoice = {},
): Promise<PricedCart> {
  const text = note.trim();
  if (text.length > MAX_CART_NOTE_LENGTH) throw new CartError('VALIDATION', 'note');
  if (!z.uuid().safeParse(storeId).success) throw new CartError('NOT_FOUND');
  const settings = await readShopperCheckoutSettings(dependencies.database, storeId);
  if (!settings.orderNotes) throw new CartError('VALIDATION', 'note');
  const cart = await runInTenantContext(dependencies.database, { storeId }, async (tx) => {
    const current = await findCartByToken(tx, token);
    if (!current) throw new CartError('NOT_FOUND');
    const [saved] = await tx
      .update(carts)
      .set({
        note: text === '' ? null : text,
        updatedAt: new Date(),
        expiresAt: calculateCartExpiry(),
      })
      .where(eq(carts.id, current.id))
      .returning();
    return saved ?? current;
  });
  return describeCart(dependencies, storeId, cart, choice);
}

/**
 * Estimates the shipping of the shopper's cart to a country and governorate: the rates of
 * the zone there that the cart's value allows, in the store's currency.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param token - The cart's token, if any (an empty cart is worth 0).
 * @param destination - The country and governorate (ISO 3166).
 * @param choice - Language and market.
 * @returns Whether the store ships there, and the rates.
 * @throws CartError `NOT_FOUND`, `VALIDATION` naming the field.
 * @see selectShippingZone - the zone for the address.
 */
export async function listCartShippingRates(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  token: string | null,
  destination: { readonly country: string; readonly region: string | null },
  choice: ShopperChoice = {},
): Promise<CartShippingEstimate> {
  const where = parseCartInput(DESTINATION_INPUT, destination);
  const cart = await readCart(dependencies, storeId, token, choice);
  const zones = await readCheckoutShippingZones(dependencies.database, storeId);
  const zone = selectShippingZone(zones, where);
  if (!zone) return { shipsThere: false, rates: [] };
  const found = await requireCartVariants(dependencies, storeId, [], choice);
  // Rate conditions are in the store's currency: a cart priced in another counts as 0.
  const subtotal = cart.subtotal.currency === found.storeCurrency ? cart.subtotal.amountMinor : 0;
  return {
    shipsThere: true,
    rates: listAvailableShippingRates(zone, { region: where.region, subtotal }).map((rate) => ({
      name: rate.name,
      minDays: rate.minDays,
      maxDays: rate.maxDays,
      price: { amountMinor: rate.price, currency: found.storeCurrency },
      codAllowed: rate.codAllowed && zone.codEnabled,
    })),
  };
}

/**
 * Deletes the shopper's cart once its order is placed, in the order's transaction (P4-05).
 *
 * @param tx - The order's transaction, in the store's context.
 * @param token - The cart's token.
 * @returns Whether a cart was deleted.
 */
export async function deleteCartByToken(tx: TenantTransaction, token: string): Promise<boolean> {
  if (!isCartTokenShaped(token)) return false;
  const deleted = await tx
    .delete(carts)
    .where(eq(carts.tokenHash, hashCartToken(token)))
    .returning({ id: carts.id });
  return deleted.length > 0;
}
