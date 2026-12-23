// Shared set-up of the inventory tests (P2-07, P2-08): an account with two stores, a shared
// warehouse and a third-party location.
import { createProduct } from '../src/modules/catalog/index.ts';
import {
  InventoryError,
  applyInventoryAdjustment,
  createLocation,
  linkStoreLocation,
} from '../src/modules/inventory/index.ts';
import { client, createCatalogStore } from './store-harness.ts';

// The error an inventory call throws.
export async function catchInventoryError(work: Promise<unknown>): Promise<InventoryError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof InventoryError) return error;
    throw error;
  }
  throw new Error('expected an InventoryError');
}

// An account with two stores selling the same shirt (same SKU), a shared warehouse linked to
// both, and a third-party location linked to the first.
/** What {@link createInventoryAccount} makes. */
export interface InventoryAccount {
  readonly owner: string;
  readonly accountId: string;
  readonly storeA: string;
  readonly storeB: string;
  readonly variantA: string;
  readonly variantB: string;
  readonly warehouseId: string;
  readonly thirdPartyId: string;
}

export async function createInventoryAccount(): Promise<InventoryAccount> {
  const first = await createCatalogStore();
  const second = await createCatalogStore(first.owner, first.accountId);
  const { owner, accountId } = first;
  const sku = `INV-${first.storeId.slice(0, 6)}`;
  const shirt = (storeId: string) =>
    createProduct(client, owner, storeId, {
      title: 'Linen Shirt',
      variants: [{ sku, priceMinor: 25_000 }],
    });
  const [shirtA, shirtB] = await Promise.all([shirt(first.storeId), shirt(second.storeId)]);
  const warehouse = await createLocation(client, owner, accountId, {
    name: 'Amman Central',
    kind: 'warehouse',
    country: 'JO',
    city: 'Amman',
    capacityUnits: 1_000,
  });
  const thirdParty = await createLocation(client, owner, accountId, {
    name: 'Dubai 3PL',
    kind: 'third_party',
    operatorName: 'ShipHub',
    country: 'AE',
  });
  const warehouseId = warehouse.location.id;
  const thirdPartyId = thirdParty.location.id;
  await linkStoreLocation(client, owner, first.storeId, warehouseId);
  await linkStoreLocation(client, owner, first.storeId, thirdPartyId);
  await linkStoreLocation(client, owner, second.storeId, warehouseId);
  return {
    owner,
    accountId,
    storeA: first.storeId,
    storeB: second.storeId,
    variantA: shirtA.variants[0]?.id ?? '',
    variantB: shirtB.variants[0]?.id ?? '',
    warehouseId,
    thirdPartyId,
  };
}

/**
 * Puts a shirt (one size, 25 JOD) with stock at the warehouse, and a gift card sold without
 * counting (5 JOD), on sale in a store: what the cart and checkout tests sell (P4-04, P4-05).
 *
 * @param account - The store's account, its owner and warehouse.
 * @param units - The shirts in stock.
 * @returns The shirt's product and the two variants.
 */
export async function createStockedShopProducts(
  account: Pick<InventoryAccount, 'owner' | 'storeA' | 'warehouseId'>,
  units: number,
): Promise<{ shirtProductId: string; shirt: string; card: string }> {
  const { owner, storeA: storeId, warehouseId } = account;
  const shirt = await createProduct(client, owner, storeId, {
    title: 'Shirt',
    status: 'active',
    options: [{ name: 'Size', values: ['M'] }],
    variants: [{ optionValues: ['M'], priceMinor: 25_000 }],
  });
  const shirtId = shirt.variants[0]?.id ?? '';
  await applyInventoryAdjustment(client, owner, storeId, {
    locationId: warehouseId,
    variantId: shirtId,
    delta: units,
    reason: 'received',
  });
  const card = await createProduct(client, owner, storeId, {
    title: 'Gift card',
    status: 'active',
    variants: [{ priceMinor: 5_000, trackQuantity: false }],
  });
  return { shirtProductId: shirt.product.id, shirt: shirtId, card: card.variants[0]?.id ?? '' };
}
