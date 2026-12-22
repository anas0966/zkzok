/**
 * Shipping in the admin's GraphQL schema (P4-03c): screen 42's zones and rates and screen
 * 121's editor, read with settings: view, changed with settings: edit and recorded in the
 * activity log by zone name.
 * @module shipping
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  deleteShippingZone,
  listShippingZones,
  saveShippingZone,
  updateShippingZoneCod,
  type ShippingRateRecord,
  type ShippingZoneRecord,
} from './zones.ts';

const ShippingRateType = builder.objectRef<ShippingRateRecord>('ShippingRate').implement({
  description: 'A delivery option of a zone, with its price and conditions (screen 121).',
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    minDays: t.exposeInt('minDays', { nullable: true }),
    maxDays: t.exposeInt('maxDays', { nullable: true }),
    price: t.field({
      type: 'MinorAmount',
      description: 'In the store currency’s minor unit; 0 is free shipping.',
      resolve: (rate) => rate.price,
    }),
    minSubtotal: t.field({
      type: 'MinorAmount',
      nullable: true,
      description: 'The order subtotal from which the rate applies.',
      resolve: (rate) => rate.minSubtotal,
    }),
    maxSubtotal: t.field({
      type: 'MinorAmount',
      nullable: true,
      description: 'The order subtotal up to which the rate applies.',
      resolve: (rate) => rate.maxSubtotal,
    }),
    regions: t.exposeStringList('regions', {
      description: '"Only in": regions of the zone; empty is the whole zone.',
    }),
    cutoff: t.exposeString('cutoff', {
      nullable: true,
      description: 'The last order time for the estimate, `HH:MM`.',
    }),
    codAllowed: t.exposeBoolean('codAllowed'),
  }),
});

const ShippingZoneType = builder.objectRef<ShippingZoneRecord>('ShippingZone').implement({
  description: 'Where the store ships, its rates, and cash on delivery there (screen 42).',
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    countries: t.exposeStringList('countries'),
    regions: t.exposeStringList('regions', {
      description: 'ISO 3166-2 regions; a country with none of them listed is covered whole.',
    }),
    restOfWorld: t.exposeBoolean('restOfWorld'),
    codEnabled: t.exposeBoolean('codEnabled'),
    codFee: t.field({ type: 'MinorAmount', resolve: (zone) => zone.codFee }),
    rates: t.field({ type: [ShippingRateType], resolve: (zone) => zone.rates }),
  }),
});

const ShippingRateInputType = builder.inputType('ShippingRateInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    minDays: t.int(),
    maxDays: t.int(),
    price: t.field({ type: 'MinorAmount', required: true }),
    minSubtotal: t.field({ type: 'MinorAmount' }),
    maxSubtotal: t.field({ type: 'MinorAmount' }),
    regions: t.stringList(),
    cutoff: t.string(),
    codAllowed: t.boolean(),
  }),
});

const ShippingZoneInputType = builder.inputType('ShippingZoneInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    countries: t.stringList({ required: true }),
    regions: t.stringList(),
    restOfWorld: t.boolean(),
    codEnabled: t.boolean(),
    codFee: t.field({ type: 'MinorAmount' }),
    rates: t.field({ type: [ShippingRateInputType], required: true }),
  }),
});

const ShippingZoneCodInputType = builder.inputType('ShippingZoneCodInput', {
  fields: (t) => ({
    codEnabled: t.boolean({ required: true }),
    codFee: t.field({ type: 'MinorAmount', required: true }),
  }),
});

/**
 * Adds the shipping query and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerShippingGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    storeShippingZones: t.field({
      type: [ShippingZoneType],
      description: 'The store’s shipping zones with their rates (screen 42).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listShippingZones(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
  }));
  builder.mutationFields((t) => ({
    saveShippingZone: t.field({
      type: ShippingZoneType,
      description: 'Saves a zone with its rates; a new one without `zoneId`.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        zoneId: t.arg.id(),
        input: t.arg({ type: ShippingZoneInputType, required: true }),
      },
      resolve: (_root, { storeId, zoneId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => saveShippingZone(database, userId, storeId, zoneId ?? null, input),
          (zone) => ({ action: 'store.shippingZoneSaved', details: { name: zone.name } }),
        ),
    }),
    updateShippingZoneCod: t.field({
      type: ShippingZoneType,
      description: 'Turns cash on delivery on or off in a zone and sets its fee.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        zoneId: t.arg.id({ required: true }),
        input: t.arg({ type: ShippingZoneCodInputType, required: true }),
      },
      resolve: (_root, { storeId, zoneId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => updateShippingZoneCod(database, userId, storeId, zoneId, input),
          (zone) => ({
            action: 'store.shippingCodChanged',
            details: { name: zone.name, enabled: zone.codEnabled },
          }),
        ),
    }),
    deleteShippingZone: t.field({
      type: 'ID',
      description: 'Deletes a zone with its rates; answers its id.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        zoneId: t.arg.id({ required: true }),
      },
      resolve: async (_root, { storeId, zoneId }, context) =>
        (
          await runStoreAudited(
            context,
            storeId,
            (database, userId) => deleteShippingZone(database, userId, storeId, zoneId),
            (zone) => ({ action: 'store.shippingZoneDeleted', details: { name: zone.name } }),
          )
        ).id,
    }),
  }));
}
