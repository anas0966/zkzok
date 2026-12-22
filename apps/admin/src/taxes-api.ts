/**
 * GraphQL operations of the taxes screen (Figma 43, P4-03d), typed from the API's schema
 * (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const TAX_REGION_FIELDS = parseGraphql(`
  fragment TaxRegionFields on TaxRegion { id country taxName rateBasisPoints registrationNumber status }
`);

/** A tax region as screen 43 shows it. */
export type TaxRegionRecord = ResultOf<typeof TAX_REGION_FIELDS>;

const STORE_TAXES = parseGraphql(
  `query StoreTaxes($storeId: ID!) {
    storeTaxRegions(storeId: $storeId) { ...TaxRegionFields }
    storeTaxSettings(storeId: $storeId) { pricesIncludeTax chargeTaxOnShipping }
  }`,
  [TAX_REGION_FIELDS],
);

/** A store's tax regions and calculation settings. */
export type StoreTaxesRecord = ResultOf<typeof STORE_TAXES>;

const SAVE_TAX_REGION = parseGraphql(
  `mutation SaveStoreTaxRegion($storeId: ID!, $regionId: ID, $input: TaxRegionInput!) {
    saveStoreTaxRegion(storeId: $storeId, regionId: $regionId, input: $input) { ...TaxRegionFields }
  }`,
  [TAX_REGION_FIELDS],
);

/** What a tax region save sends. */
export type TaxRegionInput = VariablesOf<typeof SAVE_TAX_REGION>['input'];

const DELETE_TAX_REGION = parseGraphql(`
  mutation DeleteStoreTaxRegion($storeId: ID!, $regionId: ID!) {
    deleteStoreTaxRegion(storeId: $storeId, regionId: $regionId)
  }
`);

const SAVE_TAX_SETTINGS = parseGraphql(`
  mutation SaveStoreTaxSettings($storeId: ID!, $input: TaxSettingsInput!) {
    saveStoreTaxSettings(storeId: $storeId, input: $input) { pricesIncludeTax chargeTaxOnShipping }
  }
`);

/** What a tax settings save sends. */
export type TaxSettingsInput = VariablesOf<typeof SAVE_TAX_SETTINGS>['input'];

/**
 * The query key of a store's taxes.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildStoreTaxesQueryKey(storeId: string): unknown[] {
  return ['storeTaxes', storeId];
}

/**
 * Reads the store's tax regions and calculation settings (43).
 *
 * @param storeId - The store.
 * @returns The regions and settings.
 */
export async function requestStoreTaxes(storeId: string): Promise<StoreTaxesRecord> {
  return requestGraphql(STORE_TAXES, { storeId });
}

/**
 * Adds a tax region, or saves one.
 *
 * @param storeId - The store.
 * @param regionId - The region, or `null` for a new one.
 * @param input - The country, tax name, rate and registration.
 * @returns The saved region.
 * @throws GraphqlRequestError `VALIDATION` naming the field (`country` when taken).
 */
export async function submitTaxRegion(
  storeId: string,
  regionId: string | null,
  input: TaxRegionInput,
): Promise<TaxRegionRecord> {
  return (await requestGraphql(SAVE_TAX_REGION, { storeId, regionId, input })).saveStoreTaxRegion;
}

/**
 * Deletes a tax region.
 *
 * @param storeId - The store.
 * @param regionId - The region.
 * @returns Nothing.
 */
export async function submitTaxRegionDeletion(storeId: string, regionId: string): Promise<void> {
  await requestGraphql(DELETE_TAX_REGION, { storeId, regionId });
}

/**
 * Saves how the store's taxes are calculated.
 *
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The settings after the save.
 */
export async function submitTaxSettings(
  storeId: string,
  input: TaxSettingsInput,
): Promise<StoreTaxesRecord['storeTaxSettings']> {
  return (await requestGraphql(SAVE_TAX_SETTINGS, { storeId, input })).saveStoreTaxSettings;
}
