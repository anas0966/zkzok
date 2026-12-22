/**
 * The store's taxes in the admin's GraphQL schema (P4-03d, screen 43): its tax regions and
 * calculation settings, read with settings: view, changed with settings: edit and recorded in
 * the activity log.
 * @module checkout
 */
import {
  builder,
  removeNullFields,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  deleteStoreTaxRegion,
  listStoreTaxRegions,
  readStoreTaxSettings,
  saveStoreTaxRegion,
  saveStoreTaxSettings,
  type TaxRegionRecord,
  type TaxSettings,
} from './taxes.ts';

const TaxRegionStatusEnum = builder.enumType('TaxRegionStatus', {
  description: 'No tax (0%), a rate waiting for a registration number, or collecting.',
  values: ['noTax', 'needsRegistration', 'collecting'] as const,
});

const TaxRegionType = builder.objectRef<TaxRegionRecord>('TaxRegion').implement({
  description: 'A tax the store collects in a country (screen 43).',
  fields: (t) => ({
    id: t.exposeID('id'),
    country: t.exposeString('country'),
    taxName: t.exposeString('taxName'),
    rateBasisPoints: t.exposeInt('rateBasisPoints', { description: '1600 is 16%.' }),
    registrationNumber: t.exposeString('registrationNumber', { nullable: true }),
    status: t.field({ type: TaxRegionStatusEnum, resolve: (region) => region.status }),
  }),
});

const TaxSettingsType = builder.objectRef<TaxSettings>('TaxSettings').implement({
  description: 'How the store’s taxes are calculated (screen 43).',
  fields: (t) => ({
    pricesIncludeTax: t.exposeBoolean('pricesIncludeTax'),
    chargeTaxOnShipping: t.exposeBoolean('chargeTaxOnShipping'),
  }),
});

const TaxRegionInputType = builder.inputType('TaxRegionInput', {
  fields: (t) => ({
    country: t.string({ required: true }),
    taxName: t.string({ required: true }),
    rateBasisPoints: t.int({ required: true }),
    registrationNumber: t.string(),
  }),
});

const TaxSettingsInputType = builder.inputType('TaxSettingsInput', {
  fields: (t) => ({
    pricesIncludeTax: t.boolean(),
    chargeTaxOnShipping: t.boolean(),
  }),
});

/**
 * Adds the tax queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerTaxGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    storeTaxRegions: t.field({
      type: [TaxRegionType],
      description: 'The store’s tax regions, in the order they were added.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listStoreTaxRegions(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
    storeTaxSettings: t.field({
      type: TaxSettingsType,
      description: 'How the store’s taxes are calculated.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStoreTaxSettings(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
  }));
  builder.mutationFields((t) => ({
    saveStoreTaxRegion: t.field({
      type: TaxRegionType,
      description: 'Adds a tax region without `regionId`, else saves it; one per country.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        regionId: t.arg.id(),
        input: t.arg({ type: TaxRegionInputType, required: true }),
      },
      resolve: (_root, { storeId, regionId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveStoreTaxRegion(database, userId, storeId, regionId ?? null, input),
          (region) => ({ action: 'store.taxRegionSaved', details: { country: region.country } }),
        ),
    }),
    deleteStoreTaxRegion: t.field({
      type: 'ID',
      description: 'Deletes a tax region; answers its id.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        regionId: t.arg.id({ required: true }),
      },
      resolve: async (_root, { storeId, regionId }, context) =>
        (
          await runStoreAudited(
            context,
            storeId,
            (database, userId) => deleteStoreTaxRegion(database, userId, storeId, regionId),
            (region) => ({
              action: 'store.taxRegionDeleted',
              details: { country: region.country },
            }),
          )
        ).id,
    }),
    saveStoreTaxSettings: t.field({
      type: TaxSettingsType,
      description: 'Saves how the store’s taxes are calculated.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: TaxSettingsInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveStoreTaxSettings(database, userId, storeId, removeNullFields(input)),
          () => ({ action: 'store.taxSettingsChanged' }),
        ),
    }),
  }));
}
