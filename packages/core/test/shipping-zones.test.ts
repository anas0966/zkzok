// Shipping zones against the real test database (docs/tasks/P4-03-sales-settings.md,
// P4-03c): a zone saves whole with its rates under the store's general profile; two zones
// never cover the same destination; cash on delivery changes alone; settings editors only.
import { describe, expect, it } from 'vitest';
import {
  deleteShippingZone,
  listShippingZones,
  readCheckoutShippingZones,
  saveShippingZone,
  ShippingError,
  updateShippingZoneCod,
  type ShippingZoneInput,
} from '../src/modules/shipping/index.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const JORDAN: ShippingZoneInput = {
  name: 'Jordan',
  countries: ['JO'],
  codEnabled: true,
  codFee: 2000,
  rates: [
    { name: 'Standard', minDays: 2, maxDays: 3, price: 3000 },
    { name: 'Express', minDays: 1, maxDays: 1, price: 7000, regions: ['JO-AM'], cutoff: '14:00' },
    { name: 'Free shipping', price: 0, minSubtotal: 50000 },
  ],
};

/**
 * Runs a call and returns the refusal's code and field.
 *
 * @param work - The call.
 * @returns The code and field.
 */
async function catchShippingError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ShippingError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a ShippingError');
}

describe('shipping zones', () => {
  it('saves a zone with its rates, and lists it', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await listShippingZones(client, owner, storeId)).toEqual([]);
    const saved = await saveShippingZone(client, owner, storeId, null, JORDAN);
    expect(saved).toMatchObject({
      name: 'Jordan',
      countries: ['JO'],
      regions: [],
      restOfWorld: false,
      codEnabled: true,
      codFee: 2000,
    });
    expect(saved.rates.map((rate) => [rate.name, rate.price, rate.regions, rate.cutoff])).toEqual([
      ['Standard', 3000, [], null],
      ['Express', 7000, ['JO-AM'], '14:00'],
      ['Free shipping', 0, [], null],
    ]);
    expect(await listShippingZones(client, owner, storeId)).toEqual([saved]);
    // The checkout reads the same zones without a person, for its own store only.
    expect(await readCheckoutShippingZones(client, storeId)).toEqual([saved]);
    const other = await createCatalogStore();
    expect(await readCheckoutShippingZones(client, other.storeId)).toEqual([]);
  });

  it('replaces the rates of a saved zone, and keeps zones in their order', async () => {
    const { owner, storeId } = await createCatalogStore();
    const jordan = await saveShippingZone(client, owner, storeId, null, JORDAN);
    await saveShippingZone(client, owner, storeId, null, {
      name: 'Gulf',
      countries: ['AE', 'SA'],
      rates: [{ name: 'Gulf standard', price: 10000 }],
    });
    const changed = await saveShippingZone(client, owner, storeId, jordan.id, {
      ...JORDAN,
      name: 'Jordan (all)',
      rates: [{ name: 'Flat', price: 2500 }],
    });
    expect(changed.id).toBe(jordan.id);
    expect(changed.rates.map((rate) => rate.name)).toEqual(['Flat']);
    const zones = await listShippingZones(client, owner, storeId);
    expect(zones.map((zone) => zone.name)).toEqual(['Jordan (all)', 'Gulf']);
  });

  it('refuses a destination another zone covers, but splits a country by regions', async () => {
    const { owner, storeId } = await createCatalogStore();
    await saveShippingZone(client, owner, storeId, null, {
      name: 'Amman',
      countries: ['JO'],
      regions: ['JO-AM'],
      rates: [{ name: 'Same day', price: 2000 }],
    });
    expect(
      await catchShippingError(saveShippingZone(client, owner, storeId, null, JORDAN)),
    ).toEqual(['VALIDATION', 'countries']);
    await saveShippingZone(client, owner, storeId, null, {
      name: 'North',
      countries: ['JO'],
      regions: ['JO-IR', 'JO-AJ'],
      rates: [{ name: 'Standard', price: 3000 }],
    });
    expect(
      await catchShippingError(
        saveShippingZone(client, owner, storeId, null, {
          name: 'Irbid again',
          countries: ['JO'],
          regions: ['JO-IR'],
          rates: [{ name: 'Standard', price: 3000 }],
        }),
      ),
    ).toEqual(['VALIDATION', 'regions']);
  });

  it('keeps one rest-of-countries zone', async () => {
    const { owner, storeId } = await createCatalogStore();
    const rest = {
      name: 'Rest of world',
      countries: [],
      restOfWorld: true,
      rates: [{ name: 'International', price: 25000 }],
    };
    await saveShippingZone(client, owner, storeId, null, rest);
    expect(await catchShippingError(saveShippingZone(client, owner, storeId, null, rest))).toEqual([
      'VALIDATION',
      'restOfWorld',
    ]);
  });

  it('changes cash on delivery alone, and deletes a zone with its rates', async () => {
    const { owner, storeId } = await createCatalogStore();
    const jordan = await saveShippingZone(client, owner, storeId, null, JORDAN);
    const cod = await updateShippingZoneCod(client, owner, storeId, jordan.id, {
      codEnabled: false,
      codFee: 3000,
    });
    expect(cod).toMatchObject({ codEnabled: false, codFee: 3000, rates: jordan.rates });
    expect(
      await catchShippingError(
        updateShippingZoneCod(client, owner, storeId, jordan.id, { codEnabled: true, codFee: -1 }),
      ),
    ).toEqual(['VALIDATION', 'codFee']);
    expect((await deleteShippingZone(client, owner, storeId, jordan.id)).name).toBe('Jordan');
    expect(await listShippingZones(client, owner, storeId)).toEqual([]);
    expect(await catchShippingError(deleteShippingZone(client, owner, storeId, jordan.id))).toEqual(
      ['NOT_FOUND', undefined],
    );
  });

  it('lets settings viewers read, editors change, nobody change an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const zone = await saveShippingZone(client, owner, storeId, null, JORDAN);
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect(await listShippingZones(client, manager, storeId)).toHaveLength(1);
    expect(
      await catchShippingError(saveShippingZone(client, manager, storeId, null, JORDAN)),
    ).toEqual(['FORBIDDEN', undefined]);
    const other = await createCatalogStore();
    expect(await catchShippingError(listShippingZones(client, other.owner, storeId))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    // Another store's zone is not found in this one.
    expect(
      await catchShippingError(deleteShippingZone(client, other.owner, other.storeId, zone.id)),
    ).toEqual(['NOT_FOUND', undefined]);
    await archiveStore(client, owner, storeId);
    expect(await catchShippingError(deleteShippingZone(client, owner, storeId, zone.id))).toEqual([
      'ARCHIVED',
      undefined,
    ]);
  });
});
