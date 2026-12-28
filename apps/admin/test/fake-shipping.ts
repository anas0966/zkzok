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
  /** The store's boxes (P5-08). */
  packages: [] as {
    id: string;
    name: string;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    weightGrams: number;
    isDefault: boolean;
  }[],
  /** What the connected carriers ask for a label (57); none without a shipping app. */
  labelQuotes: [] as {
    appId: string;
    appName: string;
    service: string;
    serviceName: string;
    amount: number;
    currency: string;
    minDays: number | null;
    maxDays: number | null;
  }[],
  /** The parcels the quotes were asked for. */
  quoteRequests: [] as Record<string, unknown>[],
  /** The shipping apps connected to the store, with their services. */
  carriers: [] as {
    appId: string;
    appName: string;
    mode: 'test' | 'live';
    status: string;
    services: { code: string; name: string }[];
  }[],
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
  fakeShipping.packages = [];
  fakeShipping.carriers = [];
  fakeShipping.labelQuotes = [];
  fakeShipping.quoteRequests = [];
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
  if (query.includes('query StoreShippingPackages')) {
    return buildGraphqlReply({ storeShippingPackages: fakeShipping.packages });
  }
  if (query.includes('query OrderLabelQuotes')) {
    fakeShipping.quoteRequests.push(variables);
    return buildGraphqlReply({
      orderLabelQuotes: { codAmount: null, quotes: fakeShipping.labelQuotes },
    });
  }
  if (query.includes('query StoreCarriers')) {
    return buildGraphqlReply({ storeCarriers: fakeShipping.carriers });
  }
  if (query.includes('mutation SaveShippingPackage')) {
    const input = variables['input'] as Omit<(typeof fakeShipping.packages)[number], 'id'>;
    const packageId = (variables['packageId'] as string | null | undefined) ?? null;
    const isDefault = input.isDefault || fakeShipping.packages.length === 0;
    const saved = { ...input, id: packageId ?? createFakeShippingId('package'), isDefault };
    fakeShipping.packages = [
      ...fakeShipping.packages
        .filter((box) => box.id !== saved.id)
        .map((box) => (isDefault ? { ...box, isDefault: false } : box)),
      saved,
    ];
    return buildGraphqlReply({ saveShippingPackage: saved });
  }
  if (query.includes('mutation DeleteShippingPackage')) {
    fakeShipping.packages = fakeShipping.packages.filter(
      (box) => box.id !== variables['packageId'],
    );
    return buildGraphqlReply({ deleteShippingPackage: variables['packageId'] });
  }
  if (query.includes('mutation DeleteShippingZone')) {
    fakeShipping.zones = fakeShipping.zones.filter((zone) => zone.id !== zoneId);
    return buildGraphqlReply({ deleteShippingZone: zoneId });
  }
  return null;
}
