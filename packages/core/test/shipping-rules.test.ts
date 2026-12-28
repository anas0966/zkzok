// Shipping rules (docs/tasks/P4-03-sales-settings.md, P4-03c): a zone's input is checked and
// normalized, destinations of two zones never overlap, and the checkout picks the most precise
// zone for an address and the rates its order may use.
import { describe, expect, it } from 'vitest';
import {
  findShippingZoneOverlap,
  listAvailableShippingRates,
  parseShippingZoneInput,
  selectShippingZone,
  type ShippingZoneInput,
} from '../src/modules/shipping/rules.ts';

/**
 * Builds a valid zone, changed per test.
 *
 * @param change - What the test changes.
 * @returns The zone's input.
 */
function buildZoneInput(change: Partial<ShippingZoneInput> = {}): ShippingZoneInput {
  return {
    name: ' Jordan ',
    countries: ['jo'],
    regions: [],
    codEnabled: true,
    codFee: 2000,
    rates: [{ name: 'Standard', minDays: 2, maxDays: 3, price: 3000 }],
    ...change,
  };
}

/**
 * Reads the field a refused input names.
 *
 * @param input - The input.
 * @returns The refusal's field.
 */
function readRefusedField(input: ShippingZoneInput): string | undefined {
  try {
    parseShippingZoneInput(input);
  } catch (error) {
    return (error as { field?: string }).field;
  }
  return undefined;
}

describe('parseShippingZoneInput', () => {
  it('trims, upper-cases and fills the defaults', () => {
    expect(parseShippingZoneInput(buildZoneInput())).toEqual({
      name: 'Jordan',
      countries: ['JO'],
      regions: [],
      restOfWorld: false,
      codEnabled: true,
      codFee: 2000,
      rates: [
        {
          name: 'Standard',
          minDays: 2,
          maxDays: 3,
          price: 3000,
          minSubtotal: null,
          maxSubtotal: null,
          regions: [],
          cutoff: null,
          codAllowed: true,
          carrier: null,
        },
      ],
    });
  });

  it('keeps a country split by its regions, and drops repeats', () => {
    const zone = parseShippingZoneInput(buildZoneInput({ regions: ['jo-am', 'JO-AM', 'JO-IR'] }));
    expect(zone.regions).toEqual(['JO-AM', 'JO-IR']);
  });

  it.each([
    [{ name: '  ' }, 'name'],
    [{ name: 'x'.repeat(61) }, 'name'],
    [{ countries: [] }, 'countries'],
    [{ countries: ['XX'] }, 'countries'],
    [{ regions: ['SA-01'] }, 'regions'],
    [{ regions: ['JO-ZZ'] }, 'regions'],
    [{ restOfWorld: true }, 'countries'],
    [{ codFee: -1 }, 'codFee'],
    [{ codFee: 1.5 }, 'codFee'],
    [{ rates: [] }, 'rates'],
    [{ rates: Array.from({ length: 21 }, () => ({ name: 'R', price: 0 })) }, 'rates'],
    [{ rates: [{ name: 'R', price: -5 }] }, 'rates.0.price'],
    [{ rates: [{ name: 'R', price: 1e13 }] }, 'rates.0.price'],
    [{ rates: [{ name: '', price: 0 }] }, 'rates.0.name'],
    [{ rates: [{ name: 'R', price: 0, minDays: 3, maxDays: 2 }] }, 'rates.0.maxDays'],
    [{ rates: [{ name: 'R', price: 0, minDays: 61 }] }, 'rates.0.minDays'],
    [
      { rates: [{ name: 'R', price: 0, minSubtotal: 500, maxSubtotal: 100 }] },
      'rates.0.maxSubtotal',
    ],
    [{ rates: [{ name: 'R', price: 0, cutoff: '25:00' }] }, 'rates.0.cutoff'],
    [{ rates: [{ name: 'R', price: 0, regions: ['SA-01'] }] }, 'rates.0.regions'],
  ] satisfies [Partial<ShippingZoneInput>, string][])('refuses %j on %s', (change, field) => {
    expect(readRefusedField(buildZoneInput(change))).toBe(field);
  });

  it('accepts a rest-of-countries zone without countries', () => {
    const zone = parseShippingZoneInput(
      buildZoneInput({ restOfWorld: true, countries: [], name: 'Rest of world' }),
    );
    expect(zone).toMatchObject({ restOfWorld: true, countries: [], regions: [] });
  });

  it('limits a rate to regions the zone covers', () => {
    const narrow = { regions: ['JO-AM'] };
    expect(
      readRefusedField(
        buildZoneInput({
          ...narrow,
          rates: [{ name: 'Express', price: 7000, regions: ['JO-IR'] }],
        }),
      ),
    ).toBe('rates.0.regions');
    expect(
      readRefusedField(
        buildZoneInput({
          ...narrow,
          rates: [{ name: 'Express', price: 7000, regions: ['JO-AM'] }],
        }),
      ),
    ).toBeUndefined();
  });
});

describe('findShippingZoneOverlap', () => {
  const whole = parseShippingZoneInput(buildZoneInput());
  const amman = parseShippingZoneInput(buildZoneInput({ regions: ['JO-AM'] }));
  const irbid = parseShippingZoneInput(buildZoneInput({ regions: ['JO-IR'] }));
  const gulf = parseShippingZoneInput(buildZoneInput({ countries: ['AE', 'SA'] }));

  it('finds a country two zones both cover', () => {
    expect(findShippingZoneOverlap(whole, [gulf, amman])).toBe('JO');
  });

  it('lets regions of one country be split between zones', () => {
    expect(findShippingZoneOverlap(amman, [irbid, gulf])).toBeNull();
    expect(findShippingZoneOverlap(amman, [amman])).toBe('JO-AM');
  });
});

describe('selectShippingZone and listAvailableShippingRates', () => {
  const zones = [
    { id: 'rest', ...parseShippingZoneInput(buildZoneInput({ restOfWorld: true, countries: [] })) },
    { id: 'jordan', ...parseShippingZoneInput(buildZoneInput()) },
    {
      id: 'aqaba',
      ...parseShippingZoneInput(buildZoneInput({ regions: ['JO-AQ'], codFee: 3000 })),
    },
  ];

  it('picks the region first, then the country, then the rest of countries', () => {
    expect(selectShippingZone(zones, { country: 'JO', region: 'JO-AQ' })?.id).toBe('aqaba');
    expect(selectShippingZone(zones, { country: 'JO', region: 'JO-AM' })?.id).toBe('jordan');
    expect(selectShippingZone(zones, { country: 'EG', region: null })?.id).toBe('rest');
    expect(selectShippingZone(zones.slice(1), { country: 'EG', region: null })).toBeNull();
    // A zone naming a country and one of its governorates serves that governorate only.
    const mixed = {
      id: 'mixed',
      ...parseShippingZoneInput(buildZoneInput({ countries: ['JO'], regions: ['JO-AQ'] })),
    };
    expect(
      selectShippingZone([mixed, ...zones.slice(0, 1)], { country: 'JO', region: 'JO-AM' })?.id,
    ).toBe('rest');
  });

  it('keeps the rates whose condition and regions the order meets', () => {
    const zone = parseShippingZoneInput(
      buildZoneInput({
        rates: [
          { name: 'Standard', price: 3000 },
          { name: 'Express', price: 7000, regions: ['JO-AM'] },
          { name: 'Free', price: 0, minSubtotal: 50000 },
          { name: 'Small orders', price: 1000, maxSubtotal: 9999 },
        ],
      }),
    );
    const names = (region: string, subtotal: number) =>
      listAvailableShippingRates(zone, { region, subtotal }).map((rate) => rate.name);
    expect(names('JO-AM', 60000)).toEqual(['Standard', 'Express', 'Free']);
    expect(names('JO-IR', 5000)).toEqual(['Standard', 'Small orders']);
  });
});
