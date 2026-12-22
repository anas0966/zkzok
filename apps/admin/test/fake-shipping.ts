// The store's shipping zones in memory for the admin's jsdom tests (P4-03c): a save is checked
// with the platform's own rules (the overlap and rest-of-countries checks too) and answers the
// zone with ids, as the API does.
import {
  findShippingZoneOverlap,
  parseShippingZoneInput,
  type ShippingZoneInput,
} from '@zkzok/core/shipping/rules';
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A zone as the API answers it. */
type FakeZone = ReturnType<typeof parseShippingZoneInput> & {
  readonly id: string;
  readonly rates: readonly (ReturnType<typeof parseShippingZoneInput>['rates'][number] & {
    readonly id: string;
  })[];
};

/** The fake store's zones and the saves the API received. */
export const fakeShipping = {
  zones: [] as FakeZone[],
  saves: [] as Record<string, unknown>[],
};

/** The next id the fake hands out. */
let nextFakeId = 0;

/**
 * Makes an id for a zone or rate.
 *
 * @param kind - `zone` or `rate`.
 * @returns The id.
 */
function createFakeShippingId(kind: string): string {
  nextFakeId += 1;
  return `${kind}-${String(nextFakeId)}`;
}

/**
 * Puts the store back to no zones.
 */
export function resetFakeShipping(): void {
  fakeShipping.zones = [];
  fakeShipping.saves = [];
}

/**
 * Saves a zone as the API does, or refuses the field it would refuse.
 *
 * @param zoneId - The zone, or `null` for a new one.
 * @param input - The save's input.
 * @returns The response.
 */
function saveFakeZone(zoneId: string | null, input: ShippingZoneInput): Response {
  fakeShipping.saves.push(input as unknown as Record<string, unknown>);
  let zone;
  try {
    zone = parseShippingZoneInput(input);
  } catch (error) {
    return buildGraphqlRefusal('VALIDATION', (error as { field?: string }).field ?? '');
  }
  const others = fakeShipping.zones.filter((other) => other.id !== zoneId);
  if (zone.restOfWorld && others.some((other) => other.restOfWorld)) {
    return buildGraphqlRefusal('VALIDATION', 'restOfWorld');
  }
  const shared = findShippingZoneOverlap(zone, others);
  if (shared)
    return buildGraphqlRefusal('VALIDATION', shared.includes('-') ? 'regions' : 'countries');
  const saved: FakeZone = {
    ...zone,
    id: zoneId ?? createFakeShippingId('zone'),
    rates: zone.rates.map((rate) => ({ ...rate, id: createFakeShippingId('rate') })),
  };
  fakeShipping.zones = zoneId
    ? fakeShipping.zones.map((other) => (other.id === zoneId ? saved : other))
    : [...fakeShipping.zones, saved];
  return buildGraphqlReply({ saveShippingZone: saved });
}

/**
 * Answers the shipping operations against the fake zones.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerShippingGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const zoneId = (variables['zoneId'] as string | null | undefined) ?? null;
  if (query.includes('query StoreShippingZones')) {
    return buildGraphqlReply({ storeShippingZones: fakeShipping.zones });
  }
  if (query.includes('mutation SaveShippingZone')) {
    return saveFakeZone(zoneId, variables['input'] as ShippingZoneInput);
  }
  if (query.includes('mutation UpdateShippingZoneCod')) {
    const input = variables['input'] as { codEnabled: boolean; codFee: number };
    fakeShipping.zones = fakeShipping.zones.map((zone) =>
      zone.id === zoneId ? { ...zone, ...input } : zone,
    );
    return buildGraphqlReply({
      updateShippingZoneCod: fakeShipping.zones.find((zone) => zone.id === zoneId),
    });
  }
  if (query.includes('mutation DeleteShippingZone')) {
    fakeShipping.zones = fakeShipping.zones.filter((zone) => zone.id !== zoneId);
    return buildGraphqlReply({ deleteShippingZone: zoneId });
  }
  return null;
}
