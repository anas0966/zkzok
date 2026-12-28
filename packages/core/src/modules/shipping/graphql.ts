/**
 * Shipping in the admin's GraphQL schema (P4-03c): screen 42's zones and rates and screen
 * 121's editor with live rates from shipping apps (P5-08), the store's boxes and connected
 * carriers; read with settings: view, changed with settings: edit and recorded in the activity
 * log by name.
 * @module shipping
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { AppModeEnum } from '../apps/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import { listStoreCarriers, type StoreCarrier } from './carriers.ts';
import {
  deleteShippingPackage,
  listShippingPackages,
  saveShippingPackage,
  type ShippingPackageRecord,
} from './packages.ts';
import type { ShippingRateCarrier } from './rules.ts';
import {
  deleteShippingZone,
  listShippingZones,
  saveShippingZone,
  updateShippingZoneCod,
  type ShippingRateRecord,
  type ShippingZoneRecord,
} from './zones.ts';

const ShippingRateCarrierType = builder
  .objectRef<ShippingRateCarrier>('ShippingRateCarrier')
  .implement({
    description: 'The shipping app pricing a live rate at checkout, and its backup price.',
    fields: (t) => ({
      appId: t.exposeID('appId'),
      service: t.exposeString('service'),
      fallbackPrice: t.field({
        type: 'MinorAmount',
        nullable: true,
        description: 'Shown when the app does not answer in time; null hides the rate then.',
        resolve: (carrier) => carrier.fallbackPrice,
      }),
    }),
  });

const ShippingPackageType = builder.objectRef<ShippingPackageRecord>('ShippingPackage').implement({
  description: 'A box the store ships in (screen 42); live rates are priced with the default.',
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    lengthCm: t.exposeInt('lengthCm'),
    widthCm: t.exposeInt('widthCm'),
    heightCm: t.exposeInt('heightCm'),
    weightGrams: t.exposeInt('weightGrams', { description: 'The empty box’s weight.' }),
    isDefault: t.exposeBoolean('isDefault'),
  }),
});

const StoreCarrierType = builder.objectRef<StoreCarrier>('StoreCarrier').implement({
  description: 'A shipping app connected to the store, with its services (42, 121).',
  fields: (t) => ({
    appId: t.exposeID('appId'),
    appName: t.exposeString('appName'),
    mode: t.expose('mode', { type: AppModeEnum }),
    status: t.exposeString('status', { description: '`connected` or `error`.' }),
    services: t.field({
      type: [
        builder.objectRef<StoreCarrier['services'][number]>('CarrierService').implement({
          fields: (f) => ({ code: f.exposeString('code'), name: f.exposeString('name') }),
        }),
      ],
      resolve: (carrier) => [...carrier.services],
    }),
  }),
});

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
    carrier: t.field({
      type: ShippingRateCarrierType,
      nullable: true,
      description: 'A live rate’s shipping app and service (P5-08); null for a fixed price.',
      resolve: (rate) => rate.carrier,
    }),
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

const ShippingRateCarrierInputType = builder.inputType('ShippingRateCarrierInput', {
  description: 'A live rate: the shipping app and service pricing it, and a backup price.',
  fields: (t) => ({
    appId: t.id({ required: true }),
    service: t.string({ required: true }),
    fallbackPrice: t.field({ type: 'MinorAmount' }),
  }),
});

const ShippingPackageInputType = builder.inputType('ShippingPackageInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    lengthCm: t.int({ required: true }),
    widthCm: t.int({ required: true }),
    heightCm: t.int({ required: true }),
    weightGrams: t.int({ required: true }),
    isDefault: t.boolean(),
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
    carrier: t.field({ type: ShippingRateCarrierInputType }),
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
    storeShippingPackages: t.field({
      type: [ShippingPackageType],
      description: 'The boxes the store ships in, the default first (screen 42).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listShippingPackages(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
    storeCarriers: t.field({
      type: [StoreCarrierType],
      description: 'The shipping apps connected to the store, with their services (42, 121).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listStoreCarriers(
          {
            database: context.database,
            carriers: context.shippingApps.carriers,
            webhookBaseUrl: context.paymentApps.webhookBaseUrl,
          },
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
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
    saveShippingPackage: t.field({
      type: ShippingPackageType,
      description: 'Saves a box; a new one without `packageId`.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        packageId: t.arg.id(),
        input: t.arg({ type: ShippingPackageInputType, required: true }),
      },
      resolve: (_root, { storeId, packageId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveShippingPackage(database, userId, storeId, packageId ?? null, input),
          (box) => ({ action: 'store.shippingPackageSaved', details: { name: box.name } }),
        ),
    }),
    deleteShippingPackage: t.field({
      type: 'ID',
      description: 'Deletes a box; answers its id.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), packageId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, packageId }, context) =>
        (
          await runStoreAudited(
            context,
            storeId,
            (database, userId) => deleteShippingPackage(database, userId, storeId, packageId),
            (box) => ({ action: 'store.shippingPackageDeleted', details: { name: box.name } }),
          )
        ).id,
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
