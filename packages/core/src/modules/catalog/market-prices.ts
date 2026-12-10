/**
 * A product's fixed prices per market, in each market's currency (P2-02).
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { MARKET_COUNTRIES } from '../stores/index.ts';
import {
  CatalogError,
  requireCatalogAccess,
  requireProductDetails,
  type VariantMarketPrice,
} from './access.ts';
import { MARKET_PRICES_INPUT, parseCatalogInput, type VariantMarketPriceInput } from './inputs.ts';
import { variantMarketPrices } from './schema.ts';

/**
 * Replaces a product's fixed market prices: each in one of the store's markets, in that
 * market's currency. Markets without a fixed price use the store price (conversion between
 * currencies arrives with checkout, phase 4).
 *
 * @param client - The database client.
 * @param userId - Who saves them (needs products: edit).
 * @param storeId - The store.
 * @param productId - The product.
 * @param prices - Every fixed price the product should have; the rest are removed.
 * @returns The saved prices.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`<index>.market`
 *   outside the store's markets, `<index>.variantId` of another product, repeated pairs).
 */
export async function saveVariantMarketPrices(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
  prices: readonly VariantMarketPriceInput[],
): Promise<VariantMarketPrice[]> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(MARKET_PRICES_INPUT, prices);
  const markets = new Set([scope.store.primaryMarket, ...scope.store.otherMarkets]);
  const pairs = new Set<string>();
  parsed.forEach((price, index) => {
    const pair = `${price.variantId}:${price.market}`;
    if (!markets.has(price.market) || pairs.has(pair)) {
      throw new CatalogError('VALIDATION', `${String(index)}.market`);
    }
    pairs.add(pair);
  });
  return runInTenantContext(client, scope.context, async (tx) => {
    const { variants } = await requireProductDetails(tx, productId);
    const variantIds = new Set(variants.map((variant) => variant.id));
    const foreign = parsed.findIndex((price) => !variantIds.has(price.variantId));
    if (foreign >= 0) throw new CatalogError('VALIDATION', `${String(foreign)}.variantId`);
    await tx.delete(variantMarketPrices).where(eq(variantMarketPrices.productId, productId));
    if (parsed.length === 0) return [];
    return tx
      .insert(variantMarketPrices)
      .values(
        parsed.map((price) => ({
          ...price,
          storeId,
          productId,
          currency: MARKET_COUNTRIES[price.market],
        })),
      )
      .returning();
  });
}
