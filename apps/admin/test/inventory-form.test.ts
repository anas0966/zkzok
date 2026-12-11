// The inventory screens' forms (docs/tasks/P2-07-inventory.md): the location dialog's checks
// and conversions, the transfer route, quantities within the source, and the transfer input.
import { describe, expect, it } from 'vitest';
import {
  calculateAdjustmentDelta,
  formatVariantLabel,
  convertLocationFormToInput,
  convertLocationToForm,
  convertTransferFormToInput,
  createEmptyLocationForm,
  isTransferRouteReady,
  normalizeTransferQuantity,
} from '../src/inventory-form.ts';

describe('the location form', () => {
  it('trims texts, keeps the operator for third parties only, and checks the capacity', () => {
    const form = {
      ...createEmptyLocationForm('JO'),
      name: '  Amman Central ',
      operatorName: 'ShipHub',
      city: ' Amman ',
      capacityUnits: '25000',
    };
    expect(convertLocationFormToInput(form)).toEqual({
      input: {
        name: 'Amman Central',
        kind: 'warehouse',
        operatorName: null,
        addressLine: null,
        city: 'Amman',
        country: 'JO',
        phone: null,
        capacityUnits: 25_000,
      },
    });
    expect(convertLocationFormToInput({ ...form, kind: 'third_party' })).toMatchObject({
      input: { operatorName: 'ShipHub' },
    });
    expect(convertLocationFormToInput({ ...form, name: ' ', capacityUnits: '1.5' })).toEqual({
      errors: { name: 'required', capacityUnits: 'number' },
    });
    expect(convertLocationFormToInput({ ...form, capacityUnits: '0' })).toEqual({
      errors: { capacityUnits: 'number' },
    });
  });

  it('reads a saved location back into the form', () => {
    expect(
      convertLocationToForm({
        name: 'Dubai 3PL',
        kind: 'third_party',
        operatorName: 'ShipHub',
        addressLine: null,
        city: 'Jebel Ali',
        country: 'AE',
        phone: null,
        capacityUnits: null,
      }),
    ).toEqual({
      name: 'Dubai 3PL',
      kind: 'third_party',
      operatorName: 'ShipHub',
      addressLine: '',
      city: 'Jebel Ali',
      country: 'AE',
      phone: '',
      capacityUnits: '',
    });
  });
});

describe('the transfer form', () => {
  const route = { fromLocationId: 'l1', toLocationId: 'l2', fromStoreId: 's1', toStoreId: 's1' };
  const row = (id: string, atSource: number, toVariantId: string | null = id) => ({
    variant: { id, productTitle: 'Shirt', optionValues: ['L'], sku: id },
    toVariantId,
    atSource,
    atDestination: 0,
  });

  it('needs a complete route that moves somewhere', () => {
    expect(isTransferRouteReady(route)).toBe(true);
    expect(isTransferRouteReady({ ...route, toLocationId: '' })).toBe(false);
    expect(isTransferRouteReady({ ...route, toLocationId: 'l1' })).toBe(false);
    expect(isTransferRouteReady({ ...route, toLocationId: 'l1', toStoreId: 's2' })).toBe(true);
  });

  it('keeps quantities within the source, and sends only lines with a quantity and a match', () => {
    expect(normalizeTransferQuantity(5.7, 40)).toBe(5);
    expect(normalizeTransferQuantity(-3, 40)).toBe(0);
    expect(normalizeTransferQuantity(99, 40)).toBe(40);
    expect(normalizeTransferQuantity(Number.NaN, 40)).toBe(0);
    const fields = {
      ...route,
      reason: 'restock' as const,
      carrier: ' Aramex ',
      trackingNumber: '',
      expectedOn: '',
    };
    const rows = [row('v1', 40), row('v2', 22), row('v3', 5, null)];
    expect(convertTransferFormToInput(fields, rows, { v1: 50, v2: 0, v3: 5 })).toEqual({
      ...route,
      reason: 'restock',
      carrier: 'Aramex',
      trackingNumber: null,
      expectedOn: null,
      lines: [{ variantId: 'v1', quantity: 40 }],
    });
    expect(convertTransferFormToInput(fields, rows, {})).toBeNull();
  });
});

describe('the stock adjustment (16)', () => {
  it('saves the difference from the quantity shown, and refuses what cannot be saved', () => {
    expect(calculateAdjustmentDelta(3, '1')).toEqual({ delta: -2 });
    expect(calculateAdjustmentDelta(3, ' 10 ')).toEqual({ delta: 7 });
    expect(calculateAdjustmentDelta(3, '3')).toEqual({ error: 'unchanged' });
    for (const typed of ['', '-1', '1.5', 'abc', '999999999']) {
      expect(calculateAdjustmentDelta(3, typed)).toEqual({ error: 'invalid' });
    }
  });

  it('names a variant by its product and options', () => {
    expect(formatVariantLabel({ productTitle: 'Shirt', optionValues: ['White', 'L'] })).toBe(
      'Shirt · White / L',
    );
    expect(formatVariantLabel({ productTitle: 'Gift Card', optionValues: [] })).toBe('Gift Card');
  });
});
