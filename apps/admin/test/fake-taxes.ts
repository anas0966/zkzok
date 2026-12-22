// The store's taxes in memory for the admin's jsdom tests (P4-03d): a region is checked with
// the platform's own rules (one per country) and answered with its status, as the API does.
import {
  describeTaxRegionStatus,
  parseTaxRegionInput,
  type TaxRegionInput,
} from '@zkzok/core/checkout/tax-rules';
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A region as the API answers it. */
type FakeTaxRegion = ReturnType<typeof parseTaxRegionInput> & {
  readonly id: string;
  readonly status: ReturnType<typeof describeTaxRegionStatus>;
};

/** The fake store's taxes and the saves the API received. */
export const fakeTaxes = {
  regions: [] as FakeTaxRegion[],
  settings: { pricesIncludeTax: true, chargeTaxOnShipping: true },
  saves: [] as Record<string, unknown>[],
};

/**
 * Puts the store back to no tax regions and the default calculation.
 */
export function resetFakeTaxes(): void {
  fakeTaxes.regions = [];
  fakeTaxes.settings = { pricesIncludeTax: true, chargeTaxOnShipping: true };
  fakeTaxes.saves = [];
}

/**
 * Saves a region as the API does, or refuses the field it would refuse.
 *
 * @param regionId - The region, or `null` for a new one.
 * @param input - The save's input.
 * @returns The response.
 */
function saveFakeTaxRegion(regionId: string | null, input: TaxRegionInput): Response {
  fakeTaxes.saves.push({ ...input });
  let region;
  try {
    region = parseTaxRegionInput(input);
  } catch (error) {
    return buildGraphqlRefusal('VALIDATION', (error as { field?: string }).field ?? '');
  }
  if (
    fakeTaxes.regions.some((other) => other.id !== regionId && other.country === region.country)
  ) {
    return buildGraphqlRefusal('VALIDATION', 'country');
  }
  const saved = {
    ...region,
    id: regionId ?? `tax-${String(fakeTaxes.regions.length + 1)}`,
    status: describeTaxRegionStatus(region),
  };
  fakeTaxes.regions = regionId
    ? fakeTaxes.regions.map((other) => (other.id === regionId ? saved : other))
    : [...fakeTaxes.regions, saved];
  return buildGraphqlReply({ saveStoreTaxRegion: saved });
}

/**
 * Answers the tax operations against the fake taxes.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerTaxGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const regionId = (variables['regionId'] as string | null | undefined) ?? null;
  if (query.includes('query StoreTaxes')) {
    return buildGraphqlReply({
      storeTaxRegions: fakeTaxes.regions,
      storeTaxSettings: fakeTaxes.settings,
    });
  }
  if (query.includes('mutation SaveStoreTaxRegion')) {
    return saveFakeTaxRegion(regionId, variables['input'] as TaxRegionInput);
  }
  if (query.includes('mutation DeleteStoreTaxRegion')) {
    fakeTaxes.regions = fakeTaxes.regions.filter((region) => region.id !== regionId);
    return buildGraphqlReply({ deleteStoreTaxRegion: regionId });
  }
  if (query.includes('mutation SaveStoreTaxSettings')) {
    const input = variables['input'] as Partial<typeof fakeTaxes.settings>;
    fakeTaxes.saves.push({ ...input });
    fakeTaxes.settings = { ...fakeTaxes.settings, ...input };
    return buildGraphqlReply({ saveStoreTaxSettings: fakeTaxes.settings });
  }
  return null;
}
