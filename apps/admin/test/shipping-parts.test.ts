// The shipping apps' pure parts in the admin (docs/tasks/P5-08-shipping-interface.md, part 2):
// a live rate's form checked and turned into the API's input and back; the fulfil page's
// weight and chosen quote; the packing slip's lines; the payouts page's cash still with the
// couriers.
import { describe, expect, it } from 'vitest';
import { describeCodWaiting } from '../src/cod-remittances.tsx';
import {
  DEFAULT_SHIPMENT_METHOD,
  findChosenLabelQuote,
  readShipmentWeight,
} from '../src/fulfill-shipping.tsx';
import { listPackingSlipLines } from '../src/packing-slip-page.tsx';
import {
  convertShippingRateToForm,
  convertShippingZoneFormToInput,
  convertShippingZoneToForm,
  type ShippingZoneForm,
} from '../src/shipping-form.ts';

/**
 * Builds a zone form for Jordan with one rate changed as given.
 *
 * @param change - The rate's change.
 * @returns The form.
 */
function buildLiveZoneForm(change: Partial<ShippingZoneForm['rates'][number]>): ShippingZoneForm {
  const form = convertShippingZoneToForm(null, 'JOD', 'Standard');
  return {
    ...form,
    name: 'Jordan',
    countries: ['JO'],
    rates: form.rates.map((rate) => ({ ...rate, minDays: '2', maxDays: '3', ...change })),
  };
}

describe('a live rate in the zone form', () => {
  it('needs a carrier and service, takes a backup price or none, and needs no price', () => {
    expect(convertShippingZoneFormToInput(buildLiveZoneForm({ kind: 'live' }), 'JOD')).toEqual({
      errors: { 'rates.0.carrier': 'required' },
    });
    expect(
      convertShippingZoneFormToInput(
        buildLiveZoneForm({
          kind: 'live',
          carrierAppId: 'aramex',
          carrierService: 'express',
          fallbackPrice: 'seven',
        }),
        'JOD',
      ),
    ).toEqual({ errors: { 'rates.0.carrier.fallbackPrice': 'invalid' } });
    const saved = convertShippingZoneFormToInput(
      buildLiveZoneForm({ kind: 'live', carrierAppId: 'aramex', carrierService: 'express' }),
      'JOD',
    );
    expect(saved).toMatchObject({
      input: {
        rates: [
          { price: 0, carrier: { appId: 'aramex', service: 'express', fallbackPrice: null } },
        ],
      },
    });
  });

  it('reads a saved live rate back, and a fixed rate has no carrier', () => {
    const live = convertShippingRateToForm(
      {
        id: 'rate-1',
        name: 'Standard',
        minDays: 2,
        maxDays: 3,
        price: 0,
        minSubtotal: null,
        maxSubtotal: null,
        regions: [],
        cutoff: null,
        codAllowed: true,
        carrier: { appId: 'aramex', service: 'standard', fallbackPrice: 5000 },
      },
      'JOD',
    );
    expect(live).toMatchObject({
      kind: 'live',
      carrierAppId: 'aramex',
      carrierService: 'standard',
      fallbackPrice: '5.000',
    });
    const fixed = convertShippingZoneFormToInput(buildLiveZoneForm({ price: '3' }), 'JOD');
    expect(fixed).toMatchObject({ input: { rates: [{ price: 3000, carrier: null }] } });
  });
});

describe('the fulfil page’s label', () => {
  const quotes = {
    codAmount: null,
    quotes: [
      {
        appId: 'aramex',
        appName: 'Aramex',
        service: 'standard',
        serviceName: 'Standard',
        amount: 3000,
        currency: 'JOD',
        minDays: 2,
        maxDays: 3,
      },
    ],
  };

  it('reads a weight from 1 g to 70 kg only', () => {
    expect(readShipmentWeight(DEFAULT_SHIPMENT_METHOD)).toBe(1000);
    for (const weight of ['', '0', '1.5', '70001', 'heavy']) {
      expect(readShipmentWeight({ ...DEFAULT_SHIPMENT_METHOD, weight })).toBeNull();
    }
    expect(readShipmentWeight({ ...DEFAULT_SHIPMENT_METHOD, weight: '70000' })).toBe(70_000);
  });

  it('finds the chosen carrier’s quote, and none for tracking typed by hand', () => {
    expect(
      findChosenLabelQuote({ ...DEFAULT_SHIPMENT_METHOD, choice: 'aramex:standard' }, quotes),
    ).toMatchObject({ amount: 3000 });
    expect(findChosenLabelQuote(DEFAULT_SHIPMENT_METHOD, quotes)).toBeNull();
    expect(
      findChosenLabelQuote({ ...DEFAULT_SHIPMENT_METHOD, choice: 'aramex:x' }, undefined),
    ).toBeNull();
  });
});

describe('the packing slip and the couriers’ cash', () => {
  const line = (id: string, quantity: number, fulfilledQuantity: number) =>
    ({ id, quantity, fulfilledQuantity }) as unknown as Parameters<
      typeof listPackingSlipLines
    >[0]['lines'][number];

  it('lists the units left to ship, or every line once all have shipped', () => {
    expect(
      listPackingSlipLines({ lines: [line('a', 2, 1), line('b', 1, 1)] }).map((entry) => [
        entry.line.id,
        entry.quantity,
      ]),
    ).toEqual([['a', 1]]);
    expect(
      listPackingSlipLines({ lines: [line('a', 2, 2)] }).map((entry) => entry.quantity),
    ).toEqual([2]);
  });

  it('describes the cash still with the couriers, per currency, or nothing', () => {
    expect(describeCodWaiting('en', undefined)).toBeNull();
    expect(
      describeCodWaiting('en', {
        waiting: [{ currency: 'JOD', count: 0, amount: 0 }],
        shipments: [],
      }),
    ).toBeNull();
    expect(
      describeCodWaiting('en', {
        waiting: [
          { currency: 'JOD', count: 2, amount: 52_000 },
          { currency: 'USD', count: 1, amount: 1000 },
        ],
        shipments: [],
      }),
    ).toMatch(/52\.000.*·.*10\.00/u);
  });
});
