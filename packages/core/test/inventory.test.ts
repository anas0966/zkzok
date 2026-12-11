// The inventory module (docs/tasks/P2-07-inventory.md): locations and their links to
// stores, quantities changed by difference (also at once), the history, transfers between
// locations and between stores' shares, and who may see or move which store's stock.
import { describe, expect, it } from 'vitest';
import { createProduct } from '../src/modules/catalog/index.ts';
import {
  InventoryError,
  applyInventoryAdjustment,
  cancelTransfer,
  createLocation,
  createStoreLocation,
  createTransfer,
  findLocation,
  findStoreInventorySettings,
  linkStoreLocation,
  listInventoryMovements,
  listLocations,
  listStoreLocations,
  listTransferStock,
  listTransfers,
  markTransferReceived,
  sortStoreLocations,
  saveStoreInventorySettings,
  sendTransfer,
  setLocationArchived,
  removeStoreLocation,
  updateStoreLocation,
} from '../src/modules/inventory/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

// The error an inventory call throws.
async function catchInventoryError(work: Promise<unknown>): Promise<InventoryError> {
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
async function createInventoryAccount() {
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

describe('locations', () => {
  it('links locations to stores in priority order, with their settings', async () => {
    const { owner, accountId, storeA, warehouseId, thirdPartyId } = await createInventoryAccount();
    const linked = await listStoreLocations(client, owner, storeA);
    expect(linked.map((row) => [row.location.name, row.link.priority])).toEqual([
      ['Amman Central', 1],
      ['Dubai 3PL', 2],
    ]);
    expect(linked[0]?.otherStoreIds).toHaveLength(1);

    const reordered = await sortStoreLocations(client, owner, storeA, [thirdPartyId, warehouseId]);
    expect(reordered.map((row) => row.location.name)).toEqual(['Dubai 3PL', 'Amman Central']);
    const bad = await catchInventoryError(sortStoreLocations(client, owner, storeA, [warehouseId]));
    expect([bad.code, bad.field]).toEqual(['VALIDATION', 'locationIds']);

    const changed = await updateStoreLocation(client, owner, storeA, warehouseId, { pickup: true });
    expect(changed.find((row) => row.location.id === warehouseId)?.link.pickup).toBe(true);
    expect(await findStoreInventorySettings(client, owner, storeA)).toEqual({
      fulfilmentRule: 'priority',
      protectOtherStores: true,
    });
    expect(
      await saveStoreInventorySettings(client, owner, storeA, {
        fulfilmentRule: 'closest',
        protectOtherStores: false,
      }),
    ).toMatchObject({ fulfilmentRule: 'closest', protectOtherStores: false });

    // A store's own location serves it alone.
    const own = await createStoreLocation(client, owner, storeA, {
      name: 'Abdoun Store',
      kind: 'retail',
      country: 'JO',
    });
    const abdoun = own.find((row) => row.location.name === 'Abdoun Store');
    expect(abdoun?.location.shared).toBe(false);
    expect(abdoun?.link.priority).toBe(3);
    const other = await createCatalogStore(owner, accountId);
    const refused = await catchInventoryError(
      linkStoreLocation(client, owner, other.storeId, abdoun?.location.id ?? ''),
    );
    expect([refused.code, refused.field]).toEqual(['INVALID_STATE', 'locationId']);

    const unlinked = await removeStoreLocation(client, owner, storeA, thirdPartyId);
    expect(unlinked.map((row) => [row.location.name, row.link.priority])).toEqual([
      ['Amman Central', 1],
      ['Abdoun Store', 2],
    ]);
  });

  it('counts stock per location and store, and will not archive a location holding stock', async () => {
    const { owner, accountId, storeA, storeB, variantA, variantB, warehouseId } =
      await createInventoryAccount();
    await applyInventoryAdjustment(client, owner, storeA, {
      locationId: warehouseId,
      variantId: variantA,
      delta: 300,
      reason: 'received',
    });
    await applyInventoryAdjustment(client, owner, storeB, {
      locationId: warehouseId,
      variantId: variantB,
      delta: 120,
      reason: 'received',
    });
    const summary = await findLocation(client, owner, accountId, warehouseId);
    expect(summary).toMatchObject({ skuCount: 2, onHand: 420, incoming: 0 });
    expect(summary.stores.map((store) => [store.link.storeId, store.onHand]).sort()).toEqual(
      [
        [storeA, 300],
        [storeB, 120],
      ].sort(),
    );
    const listed = await listLocations(client, owner, accountId);
    expect(listed.map((row) => [row.location.name, row.onHand])).toEqual([
      ['Amman Central', 420],
      ['Dubai 3PL', 0],
    ]);
    const archived = await catchInventoryError(
      setLocationArchived(client, owner, accountId, warehouseId, true),
    );
    expect([archived.code, archived.field]).toEqual(['INVALID_STATE', 'stock']);
    const unlink = await catchInventoryError(
      removeStoreLocation(client, owner, storeA, warehouseId),
    );
    expect(unlink.code).toBe('INVALID_STATE');
  });
});

describe('quantities', () => {
  it('adds changes made at once, never goes below zero, and keeps the history', async () => {
    const { owner, storeA, variantA, warehouseId, variantB } = await createInventoryAccount();
    const adjust = (delta: number) =>
      applyInventoryAdjustment(client, owner, storeA, {
        locationId: warehouseId,
        variantId: variantA,
        delta,
        reason: 'count',
      });
    await Promise.all(Array.from({ length: 10 }, () => adjust(5)));
    const level = await adjust(-20);
    expect(level.onHand).toBe(30);
    const tooMany = await catchInventoryError(adjust(-31));
    expect(tooMany.code).toBe('INSUFFICIENT_STOCK');

    const history = await listInventoryMovements(client, owner, storeA, { variantId: variantA });
    expect(history).toHaveLength(11);
    expect(history[0]).toMatchObject({
      movement: { delta: -20, onHandAfter: 30, reason: 'count' },
      variant: { productTitle: 'Linen Shirt' },
    });

    // Another store's variant, or a location the store does not use, is refused.
    const foreign = await catchInventoryError(
      applyInventoryAdjustment(client, owner, storeA, {
        locationId: warehouseId,
        variantId: variantB,
        delta: 1,
        reason: 'received',
      }),
    );
    expect([foreign.code, foreign.field]).toEqual(['VALIDATION', 'variantId']);
  });
});

describe('transfers', () => {
  it('moves stock between locations: out at sending, in at receiving, back when cancelled', async () => {
    const { owner, accountId, storeA, variantA, warehouseId, thirdPartyId } =
      await createInventoryAccount();
    await applyInventoryAdjustment(client, owner, storeA, {
      locationId: thirdPartyId,
      variantId: variantA,
      delta: 40,
      reason: 'received',
    });
    const route = {
      fromLocationId: thirdPartyId,
      toLocationId: warehouseId,
      fromStoreId: storeA,
      toStoreId: storeA,
    };
    expect(await listTransferStock(client, owner, accountId, route)).toMatchObject([
      { variant: { id: variantA }, toVariantId: variantA, atSource: 40, atDestination: 0 },
    ]);

    const draft = await createTransfer(
      client,
      owner,
      accountId,
      {
        ...route,
        reason: 'restock',
        carrier: 'Aramex',
        lines: [{ variantId: variantA, quantity: 25 }],
      },
      false,
    );
    expect(draft.transfer).toMatchObject({ status: 'draft', number: 1001 });
    const sent = await sendTransfer(client, owner, accountId, draft.transfer.id);
    expect(sent.transfer.status).toBe('in_transit');
    const again = await catchInventoryError(
      sendTransfer(client, owner, accountId, draft.transfer.id),
    );
    expect(again.code).toBe('INVALID_STATE');
    let warehouse = await findLocation(client, owner, accountId, warehouseId);
    expect(warehouse).toMatchObject({ onHand: 0, incoming: 25 });

    const received = await markTransferReceived(client, owner, accountId, draft.transfer.id);
    expect(received.transfer.status).toBe('received');
    warehouse = await findLocation(client, owner, accountId, warehouseId);
    expect(warehouse).toMatchObject({ onHand: 25, incoming: 0 });

    const second = await createTransfer(
      client,
      owner,
      accountId,
      { ...route, reason: 'restock', lines: [{ variantId: variantA, quantity: 15 }] },
      true,
    );
    expect(second.transfer.number).toBe(1002);
    await cancelTransfer(client, owner, accountId, second.transfer.id);
    const source = await findLocation(client, owner, accountId, thirdPartyId);
    expect(source.onHand).toBe(15);
    const short = await catchInventoryError(
      createTransfer(
        client,
        owner,
        accountId,
        { ...route, reason: 'restock', lines: [{ variantId: variantA, quantity: 16 }] },
        true,
      ),
    );
    expect([short.code, short.field]).toEqual(['INSUFFICIENT_STOCK', 'lines.0.quantity']);
    expect(
      (await listTransfers(client, owner, accountId)).map((row) => row.transfer.status),
    ).toEqual(['cancelled', 'received']);
  });

  it('moves a share between two stores in one warehouse at once, matched by SKU', async () => {
    const { owner, accountId, storeA, storeB, variantA, variantB, warehouseId } =
      await createInventoryAccount();
    await applyInventoryAdjustment(client, owner, storeA, {
      locationId: warehouseId,
      variantId: variantA,
      delta: 50,
      reason: 'received',
    });
    const moved = await createTransfer(
      client,
      owner,
      accountId,
      {
        fromLocationId: warehouseId,
        toLocationId: warehouseId,
        fromStoreId: storeA,
        toStoreId: storeB,
        reason: 'rebalance',
        lines: [{ variantId: variantA, quantity: 20 }],
      },
      true,
    );
    expect(moved.transfer.status).toBe('received');
    expect(moved.lines[0]).toMatchObject({ fromVariantId: variantA, toVariantId: variantB });
    const shares = (await findLocation(client, owner, accountId, warehouseId)).stores;
    expect(shares.find((share) => share.link.storeId === storeA)?.onHand).toBe(30);
    expect(shares.find((share) => share.link.storeId === storeB)?.onHand).toBe(20);
  });

  it('lets a member see and move only the stores their role reaches', async () => {
    const { owner, accountId, storeA, storeB, variantA, warehouseId } =
      await createInventoryAccount();
    await applyInventoryAdjustment(client, owner, storeA, {
      locationId: warehouseId,
      variantId: variantA,
      delta: 10,
      reason: 'received',
    });
    // Fulfilment (warehouses: edit) in store B only.
    const staff = await addMemberWithRole(owner, accountId, storeB, 'fulfillment');
    const seen = await findLocation(client, staff, accountId, warehouseId);
    expect(seen.stores.map((share) => share.link.storeId)).toEqual([storeB]);
    expect(seen.onHand).toBe(0);
    const move = await catchInventoryError(
      createTransfer(
        client,
        staff,
        accountId,
        {
          fromLocationId: warehouseId,
          toLocationId: warehouseId,
          fromStoreId: storeA,
          toStoreId: storeB,
          reason: 'rebalance',
          lines: [{ variantId: variantA, quantity: 1 }],
        },
        true,
      ),
    );
    expect(move.code).toBe('FORBIDDEN');
    // Support (no warehouses access) does not see the account's warehouses at all.
    const support = await addMemberWithRole(owner, accountId, storeA, 'support');
    expect((await catchInventoryError(listLocations(client, support, accountId))).code).toBe(
      'NOT_FOUND',
    );
    const outsider = await createCatalogStore();
    expect(
      (await catchInventoryError(findLocation(client, outsider.owner, accountId, warehouseId)))
        .code,
    ).toBe('NOT_FOUND');
  });
});
