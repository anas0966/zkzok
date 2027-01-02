/**
 * The inventory module's part of the admin GraphQL API (P2-07, screens 11, 44, 87, 88):
 * locations and their totals, a store's locations and settings, quantities and their
 * history, and transfers. Account fields need `warehouses`; a store's locations need its
 * `settings`; its quantities need its `products`. The services check again themselves, and
 * narrow account totals to the stores each person reaches.
 * @module inventory
 */
import {
  builder,
  removeNullFields,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import type { VariantSummary } from '../catalog/index.ts';
import { runAccountAudited, type AuditEventInput } from '../audit/index.ts';
import { CountryEnum, runStoreAudited } from '../stores/index.ts';
import type { InventoryLevel } from './access.ts';
import { applyInventoryAdjustment, listInventoryMovements, type MovementRow } from './levels.ts';
import {
  createLocation,
  createStoreLocation,
  findLocation,
  findStoreInventorySettings,
  linkStoreLocation,
  listLocations,
  listStoreLocations,
  sortStoreLocations,
  saveStoreInventorySettings,
  setLocationArchived,
  removeStoreLocation,
  updateLocation,
  updateStoreLocation,
  type LocationStoreShare,
  type LocationSummary,
  type StoreLocation,
} from './locations.ts';
import {
  ADJUSTMENT_REASONS,
  FULFILMENT_RULES,
  LOCATION_KINDS,
  TRANSFER_REASONS,
  STOCK_STATUSES,
  TRANSFER_STATUSES,
  calculateAvailable,
  calculateCapacityPercent,
  type FulfilmentRule,
  type MovementReason,
} from './rules.ts';
import {
  countStoreLowStock,
  connectInventoryToCatalog,
  listLocationStock,
  listProductStock,
  listStoreStock,
  listStoreStockLocations,
  type InventoryStockRow,
  type LocationSkuStock,
  type LocationStock,
  type ProductStock,
  type SkuStoreStock,
  type StoreLowStock,
  type StoreStockLocation,
  type StoreStockPage,
  type VariantStock,
} from './stock.ts';
import {
  cancelTransfer,
  createTransfer,
  findTransfer,
  listTransferStock,
  listTransfers,
  markTransferReceived,
  sendTransfer,
  type TransferDetails,
  type TransferLine,
  type TransferStockRow,
} from './transfers.ts';

const LocationKindEnum = builder.enumType('LocationKind', { values: LOCATION_KINDS });
const AdjustmentReasonEnum = builder.enumType('AdjustmentReason', { values: ADJUSTMENT_REASONS });
const MovementReasonEnum = builder.enumType('MovementReason', {
  values: [
    ...ADJUSTMENT_REASONS,
    'transfer_out',
    'transfer_in',
    'transfer_cancelled',
    'fulfilled',
  ] as const satisfies readonly MovementReason[],
});
const TransferStatusEnum = builder.enumType('TransferStatus', { values: TRANSFER_STATUSES });
const TransferReasonEnum = builder.enumType('TransferReason', { values: TRANSFER_REASONS });
const FulfilmentRuleEnum = builder.enumType('FulfilmentRule', { values: FULFILMENT_RULES });
const StockStatusEnum = builder.enumType('StockStatus', { values: STOCK_STATUSES });

const InventoryVariantType = builder.objectRef<VariantSummary>('InventoryVariant').implement({
  description: 'A variant as stock screens name it.',
  fields: (t) => ({
    id: t.exposeID('id'),
    productId: t.exposeID('productId'),
    productTitle: t.exposeString('productTitle'),
    optionValues: t.exposeStringList('optionValues'),
    sku: t.exposeString('sku', { nullable: true }),
    trackQuantity: t.exposeBoolean('trackQuantity'),
    lowStockThreshold: t.exposeInt('lowStockThreshold'),
  }),
});

const LocationStoreShareType = builder
  .objectRef<LocationStoreShare>('LocationStoreShare')
  .implement({
    description: 'A store linked to a location: its settings there and its quantities.',
    fields: (t) => ({
      storeId: t.id({ resolve: ({ link }) => link.storeId }),
      priority: t.int({ resolve: ({ link }) => link.priority }),
      fulfilsOnline: t.boolean({ resolve: ({ link }) => link.fulfilsOnline }),
      pickup: t.boolean({ resolve: ({ link }) => link.pickup }),
      enabled: t.boolean({ resolve: ({ link }) => link.enabled }),
      skuCount: t.exposeInt('skuCount'),
      onHand: t.exposeInt('onHand'),
      reserved: t.exposeInt('reserved'),
      available: t.int({ resolve: (share) => calculateAvailable(share) }),
      incoming: t.exposeInt('incoming'),
    }),
  });

const LocationType = builder.objectRef<LocationSummary>('Location').implement({
  description: 'A place of the account that holds stock, with totals for the stores in reach.',
  fields: (t) => ({
    id: t.id({ resolve: ({ location }) => location.id }),
    name: t.string({ resolve: ({ location }) => location.name }),
    kind: t.field({ type: LocationKindEnum, resolve: ({ location }) => location.kind }),
    shared: t.boolean({ resolve: ({ location }) => location.shared }),
    operatorName: t.string({ nullable: true, resolve: ({ location }) => location.operatorName }),
    addressLine: t.string({ nullable: true, resolve: ({ location }) => location.addressLine }),
    city: t.string({ nullable: true, resolve: ({ location }) => location.city }),
    country: t.field({ type: CountryEnum, resolve: ({ location }) => location.country }),
    phone: t.string({ nullable: true, resolve: ({ location }) => location.phone }),
    capacityUnits: t.int({ nullable: true, resolve: ({ location }) => location.capacityUnits }),
    capacityPercent: t.int({
      nullable: true,
      resolve: ({ location, onHand }) => calculateCapacityPercent(onHand, location.capacityUnits),
    }),
    archived: t.boolean({ resolve: ({ location }) => location.archivedAt !== null }),
    skuCount: t.exposeInt('skuCount'),
    onHand: t.exposeInt('onHand'),
    incoming: t.exposeInt('incoming'),
    stores: t.field({ type: [LocationStoreShareType], resolve: (summary) => summary.stores }),
  }),
});

const StoreLocationType = builder.objectRef<StoreLocation>('StoreLocation').implement({
  description: 'A location as one store uses it (screen 44).',
  fields: (t) => ({
    locationId: t.id({ resolve: ({ location }) => location.id }),
    name: t.string({ resolve: ({ location }) => location.name }),
    kind: t.field({ type: LocationKindEnum, resolve: ({ location }) => location.kind }),
    shared: t.boolean({ resolve: ({ location }) => location.shared }),
    operatorName: t.string({ nullable: true, resolve: ({ location }) => location.operatorName }),
    city: t.string({ nullable: true, resolve: ({ location }) => location.city }),
    country: t.field({ type: CountryEnum, resolve: ({ location }) => location.country }),
    archived: t.boolean({ resolve: ({ location }) => location.archivedAt !== null }),
    priority: t.int({ resolve: ({ link }) => link.priority }),
    fulfilsOnline: t.boolean({ resolve: ({ link }) => link.fulfilsOnline }),
    pickup: t.boolean({ resolve: ({ link }) => link.pickup }),
    enabled: t.boolean({ resolve: ({ link }) => link.enabled }),
    otherStoreIds: t.idList({ resolve: (row) => row.otherStoreIds }),
  }),
});

const StoreInventorySettingsType = builder
  .objectRef<{ fulfilmentRule: FulfilmentRule; protectOtherStores: boolean }>(
    'StoreInventorySettings',
  )
  .implement({
    fields: (t) => ({
      fulfilmentRule: t.field({ type: FulfilmentRuleEnum, resolve: (row) => row.fulfilmentRule }),
      protectOtherStores: t.exposeBoolean('protectOtherStores'),
    }),
  });

const StoreStockLocationType = builder
  .objectRef<StoreStockLocation>('StoreStockLocation')
  .implement({
    description: 'Screen 16: a location the store holds stock in, with its units there.',
    fields: (t) => ({
      location: t.field({ type: StoreLocationType, resolve: (row) => row }),
      onHand: t.exposeInt('onHand'),
      skuCount: t.exposeInt('skuCount'),
    }),
  });

const InventoryStockRowType = builder.objectRef<InventoryStockRow>('InventoryStockRow').implement({
  description: 'Screen 16: a tracked variant’s quantities at one location.',
  fields: (t) => ({
    variant: t.field({ type: InventoryVariantType, resolve: (row) => row.variant }),
    onHand: t.exposeInt('onHand'),
    reserved: t.exposeInt('reserved'),
    incoming: t.exposeInt('incoming'),
    available: t.exposeInt('available'),
    status: t.field({ type: StockStatusEnum, resolve: (row) => row.status }),
  }),
});

const StoreStockPageType = builder.objectRef<StoreStockPage>('StoreStockPage').implement({
  fields: (t) => ({
    total: t.exposeInt('total'),
    rows: t.field({ type: [InventoryStockRowType], resolve: (page) => page.rows }),
  }),
});

const VariantStockLevelType = builder
  .objectRef<VariantStock['levels'][number]>('VariantStockLevel')
  .implement({
    fields: (t) => ({ locationId: t.exposeID('locationId'), available: t.exposeInt('available') }),
  });

const VariantStockType = builder.objectRef<VariantStock>('VariantStock').implement({
  fields: (t) => ({
    variantId: t.exposeID('variantId'),
    status: t.field({ type: StockStatusEnum, resolve: (row) => row.status }),
    available: t.exposeInt('available'),
    levels: t.field({ type: [VariantStockLevelType], resolve: (row) => row.levels }),
  }),
});

const ProductStockType = builder.objectRef<ProductStock>('ProductStock').implement({
  description: 'Screens 15 and 18: a product’s stock, and each variant’s per location.',
  fields: (t) => ({
    productId: t.exposeID('productId'),
    tracked: t.exposeBoolean('tracked'),
    available: t.exposeInt('available'),
    locationCount: t.exposeInt('locationCount'),
    status: t.field({ type: StockStatusEnum, resolve: (row) => row.status }),
    variants: t.field({ type: [VariantStockType], resolve: (row) => row.variants }),
  }),
});

const SkuStoreStockType = builder.objectRef<SkuStoreStock>('SkuStoreStock').implement({
  fields: (t) => ({
    storeId: t.exposeID('storeId'),
    onHand: t.exposeInt('onHand'),
    available: t.exposeInt('available'),
    status: t.field({ type: StockStatusEnum, resolve: (row) => row.status }),
  }),
});

const LocationSkuStockType = builder.objectRef<LocationSkuStock>('LocationSkuStock').implement({
  fields: (t) => ({
    sku: t.exposeString('sku', { nullable: true }),
    productTitle: t.exposeString('productTitle'),
    optionValues: t.exposeStringList('optionValues'),
    stores: t.field({ type: [SkuStoreStockType], resolve: (row) => row.stores }),
  }),
});

const StoreLowStockType = builder.objectRef<StoreLowStock>('StoreLowStock').implement({
  description: 'How many of a store’s variants are low or out, and where most are (P6-03).',
  fields: (t) => ({
    count: t.exposeInt('count'),
    locationName: t.exposeString('locationName', { nullable: true }),
  }),
});

const LocationStoreLowStockType = builder
  .objectRef<LocationStock['stores'][number]>('LocationStoreLowStock')
  .implement({
    fields: (t) => ({
      storeId: t.exposeID('storeId'),
      lowStockCount: t.exposeInt('lowStockCount'),
    }),
  });

const LocationStockType = builder.objectRef<LocationStock>('LocationStock').implement({
  description: 'Screen 11: a location’s stock by store and by SKU.',
  fields: (t) => ({
    stores: t.field({ type: [LocationStoreLowStockType], resolve: (row) => row.stores }),
    skus: t.field({ type: [LocationSkuStockType], resolve: (row) => row.skus }),
  }),
});

const StoreStockFilterInputType = builder.inputType('StoreStockFilterInput', {
  fields: (t) => ({
    locationId: t.id({ required: true }),
    search: t.string(),
    status: t.field({ type: StockStatusEnum }),
    lowOnly: t.boolean(),
    collectionId: t.id(),
  }),
});

const InventoryLevelType = builder.objectRef<InventoryLevel>('InventoryLevel').implement({
  fields: (t) => ({
    locationId: t.exposeID('locationId'),
    storeId: t.exposeID('storeId'),
    variantId: t.exposeID('variantId'),
    onHand: t.exposeInt('onHand'),
    reserved: t.exposeInt('reserved'),
    incoming: t.exposeInt('incoming'),
    available: t.int({ resolve: (level) => calculateAvailable(level) }),
  }),
});

const InventoryMovementType = builder.objectRef<MovementRow>('InventoryMovement').implement({
  description: 'One change to a quantity, in the history.',
  fields: (t) => ({
    id: t.id({ resolve: ({ movement }) => movement.id }),
    locationId: t.id({ resolve: ({ movement }) => movement.locationId }),
    variant: t.field({ type: InventoryVariantType, nullable: true, resolve: (row) => row.variant }),
    delta: t.int({ resolve: ({ movement }) => movement.delta }),
    onHandAfter: t.int({ resolve: ({ movement }) => movement.onHandAfter }),
    reason: t.field({ type: MovementReasonEnum, resolve: ({ movement }) => movement.reason }),
    note: t.string({ nullable: true, resolve: ({ movement }) => movement.note }),
    transferId: t.id({ nullable: true, resolve: ({ movement }) => movement.transferId }),
    occurredAt: t.field({ type: 'DateTime', resolve: ({ movement }) => movement.occurredAt }),
  }),
});

const TransferStockRowType = builder.objectRef<TransferStockRow>('TransferStockRow').implement({
  fields: (t) => ({
    variant: t.field({ type: InventoryVariantType, resolve: (row) => row.variant }),
    toVariantId: t.id({ nullable: true, resolve: (row) => row.toVariantId }),
    atSource: t.exposeInt('atSource'),
    atDestination: t.exposeInt('atDestination'),
  }),
});

const TransferLineType = builder.objectRef<TransferLine>('TransferLine').implement({
  fields: (t) => ({
    position: t.exposeInt('position'),
    fromVariantId: t.exposeID('fromVariantId'),
    toVariantId: t.exposeID('toVariantId'),
    quantity: t.exposeInt('quantity'),
    variant: t.field({
      type: InventoryVariantType,
      nullable: true,
      resolve: (line) => line.variant,
    }),
  }),
});

const TransferType = builder.objectRef<TransferDetails>('InventoryTransfer').implement({
  description: 'Stock moving between locations, or between stores in one location.',
  fields: (t) => ({
    id: t.id({ resolve: ({ transfer }) => transfer.id }),
    number: t.int({ resolve: ({ transfer }) => transfer.number }),
    fromLocationId: t.id({ resolve: ({ transfer }) => transfer.fromLocationId }),
    toLocationId: t.id({ resolve: ({ transfer }) => transfer.toLocationId }),
    fromStoreId: t.id({ resolve: ({ transfer }) => transfer.fromStoreId }),
    toStoreId: t.id({ resolve: ({ transfer }) => transfer.toStoreId }),
    status: t.field({ type: TransferStatusEnum, resolve: ({ transfer }) => transfer.status }),
    reason: t.field({ type: TransferReasonEnum, resolve: ({ transfer }) => transfer.reason }),
    note: t.string({ nullable: true, resolve: ({ transfer }) => transfer.note }),
    carrier: t.string({ nullable: true, resolve: ({ transfer }) => transfer.carrier }),
    trackingNumber: t.string({
      nullable: true,
      resolve: ({ transfer }) => transfer.trackingNumber,
    }),
    expectedOn: t.string({
      nullable: true,
      description: 'YYYY-MM-DD.',
      resolve: ({ transfer }) => transfer.expectedOn,
    }),
    units: t.exposeInt('units'),
    lines: t.field({ type: [TransferLineType], resolve: (details) => details.lines }),
    createdAt: t.field({ type: 'DateTime', resolve: ({ transfer }) => transfer.createdAt }),
    sentAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: ({ transfer }) => transfer.sentAt,
    }),
    receivedAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: ({ transfer }) => transfer.receivedAt,
    }),
  }),
});

const LocationInputType = builder.inputType('LocationInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    kind: t.field({ type: LocationKindEnum, required: true }),
    operatorName: t.string(),
    addressLine: t.string(),
    city: t.string(),
    country: t.field({ type: CountryEnum, required: true }),
    phone: t.string(),
    capacityUnits: t.int(),
  }),
});

const LocationLinkInputType = builder.inputType('LocationLinkInput', {
  fields: (t) => ({
    fulfilsOnline: t.boolean(),
    pickup: t.boolean(),
    enabled: t.boolean(),
  }),
});

const StoreInventorySettingsInputType = builder.inputType('StoreInventorySettingsInput', {
  fields: (t) => ({
    fulfilmentRule: t.field({ type: FulfilmentRuleEnum, required: true }),
    protectOtherStores: t.boolean({ required: true }),
  }),
});

const AdjustmentInputType = builder.inputType('InventoryAdjustmentInput', {
  fields: (t) => ({
    locationId: t.id({ required: true }),
    variantId: t.id({ required: true }),
    delta: t.int({ required: true, description: 'The change; negative to take away.' }),
    reason: t.field({ type: AdjustmentReasonEnum, required: true }),
    note: t.string(),
  }),
});

const TransferRouteInputType = builder.inputType('TransferRouteInput', {
  fields: (t) => ({
    fromLocationId: t.id({ required: true }),
    toLocationId: t.id({ required: true }),
    fromStoreId: t.id({ required: true }),
    toStoreId: t.id({ required: true }),
  }),
});

const TransferInputType = builder.inputType('InventoryTransferInput', {
  fields: (t) => ({
    fromLocationId: t.id({ required: true }),
    toLocationId: t.id({ required: true }),
    fromStoreId: t.id({ required: true }),
    toStoreId: t.id({ required: true }),
    reason: t.field({ type: TransferReasonEnum, required: true }),
    note: t.string(),
    carrier: t.string(),
    trackingNumber: t.string(),
    expectedOn: t.string({ description: 'YYYY-MM-DD.' }),
    lines: t.field({ type: [TransferLineInputType], required: true }),
  }),
});

const TransferLineInputType = builder.inputType('InventoryTransferLineInput', {
  fields: (t) => ({
    variantId: t.id({ required: true }),
    quantity: t.int({ required: true }),
  }),
});

/**
 * The scope a field needs in an account.
 *
 * @param access - View or edit.
 * @returns The scope builder for `authScopes`.
 */
function requireAccountWarehouses(access: 'view' | 'edit') {
  return (_root: unknown, { accountId }: { accountId: string | number }) => ({
    accountAccess: { id: String(accountId), area: 'warehouses' as const, access },
  });
}

/**
 * Names one of a store's locations for the audit log.
 *
 * @param locations - The store's locations.
 * @param locationId - The location.
 * @returns Its name, or an empty text when it is not among them.
 */
function readStoreLocationName(locations: readonly StoreLocation[], locationId: string): string {
  return locations.find((item) => item.location.id === locationId)?.location.name ?? '';
}

/** The audit action of each transfer status; a draft records nothing. */
const TRANSFER_STATUS_ACTIONS = {
  in_transit: 'inventory.transferSent',
  received: 'inventory.transferReceived',
  cancelled: 'inventory.transferCancelled',
} as const;

/**
 * Describes a transfer for the audit log by the status it reached (P2-11), tagged with both
 * stores so only people who see one of them see it. A share moved between two stores in one
 * warehouse (received at once) is `shareMoved`; a draft is not recorded.
 *
 * @param accountId - The account.
 * @param details - The transfer after the action.
 * @returns The event, or `null` for a draft.
 */
function describeTransferEvent(
  accountId: string,
  { transfer, units }: TransferDetails,
): AuditEventInput | null {
  if (transfer.status === 'draft') return null;
  const moved = transfer.fromLocationId === transfer.toLocationId;
  return {
    accountId,
    storeIds: [transfer.fromStoreId, transfer.toStoreId],
    action: moved ? 'inventory.shareMoved' : TRANSFER_STATUS_ACTIONS[transfer.status],
    details: { transferNumber: transfer.number, units },
  };
}

/**
 * Registers the inventory module's types and fields on the shared builder.
 *
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see createGraphqlSchema - where it is called.
 */
export function registerInventoryGraphql(): void {
  connectInventoryToCatalog();
  builder.queryFields((t) => ({
    locationStock: t.field({
      type: LocationStockType,
      authScopes: requireAccountWarehouses('view'),
      args: { accountId: t.arg.id({ required: true }), locationId: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, locationId }, context) => {
        const signedIn = requireViewer(context);
        return listLocationStock(
          signedIn.database,
          signedIn.viewer.userId,
          accountId,
          locationId,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    storeLowStock: t.field({
      type: StoreLowStockType,
      description: 'Screen 213: the store’s low or out-of-stock variants, and where most are.',
      authScopes: requireStoreArea('products', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return countStoreLowStock(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    storeStockLocations: t.field({
      type: [StoreStockLocationType],
      description: 'Screen 16: the store’s locations with its units there.',
      authScopes: requireStoreArea('products', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listStoreStockLocations(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    storeStock: t.field({
      type: StoreStockPageType,
      description: 'Screen 16: tracked variants and their quantities at one location.',
      authScopes: requireStoreArea('products', 'view'),
      args: {
        storeId: t.arg.id({ required: true }),
        filter: t.arg({ type: StoreStockFilterInputType, required: true }),
        limit: t.arg.int(),
        offset: t.arg.int(),
      },
      resolve: (_root, { storeId, filter, limit, offset }, context) => {
        const signedIn = requireViewer(context);
        const { status, ...rest } = removeNullFields(filter);
        if (status === 'untracked') return { total: 0, rows: [] };
        return listStoreStock(signedIn.database, signedIn.viewer.userId, storeId, {
          ...rest,
          locationId: filter.locationId,
          ...(status ? { status } : {}),
          ...(limit === null || limit === undefined ? {} : { limit }),
          ...(offset === null || offset === undefined ? {} : { offset }),
        }).catch(rethrowAsGraphqlError);
      },
    }),
    productStock: t.field({
      type: [ProductStockType],
      description: 'Screens 15 and 18: products’ stock.',
      authScopes: requireStoreArea('products', 'view'),
      args: {
        storeId: t.arg.id({ required: true }),
        productIds: t.arg.idList({ required: true }),
      },
      resolve: (_root, { storeId, productIds }, context) => {
        const signedIn = requireViewer(context);
        return listProductStock(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          productIds.map(String),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    locations: t.field({
      type: [LocationType],
      description: 'Screen 11: the account’s locations with their totals.',
      authScopes: requireAccountWarehouses('view'),
      args: { accountId: t.arg.id({ required: true }) },
      resolve: (_root, { accountId }, context) => {
        const signedIn = requireViewer(context);
        return listLocations(signedIn.database, signedIn.viewer.userId, accountId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    location: t.field({
      type: LocationType,
      description: 'Screen 87: one location with its linked stores.',
      authScopes: requireAccountWarehouses('view'),
      args: { accountId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, id }, context) => {
        const signedIn = requireViewer(context);
        return findLocation(signedIn.database, signedIn.viewer.userId, accountId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    transfers: t.field({
      type: [TransferType],
      description: 'The account’s transfers, newest first.',
      authScopes: requireAccountWarehouses('view'),
      args: {
        accountId: t.arg.id({ required: true }),
        status: t.arg({ type: TransferStatusEnum }),
      },
      resolve: (_root, { accountId, status }, context) => {
        const signedIn = requireViewer(context);
        return listTransfers(
          signedIn.database,
          signedIn.viewer.userId,
          accountId,
          status ?? undefined,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    transfer: t.field({
      type: TransferType,
      authScopes: requireAccountWarehouses('view'),
      args: { accountId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, id }, context) => {
        const signedIn = requireViewer(context);
        return findTransfer(signedIn.database, signedIn.viewer.userId, accountId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    transferStock: t.field({
      type: [TransferStockRowType],
      description: 'Screen 88: what can move on a route, with what the destination holds.',
      authScopes: requireAccountWarehouses('edit'),
      args: {
        accountId: t.arg.id({ required: true }),
        route: t.arg({ type: TransferRouteInputType, required: true }),
      },
      resolve: (_root, { accountId, route }, context) => {
        const signedIn = requireViewer(context);
        return listTransferStock(signedIn.database, signedIn.viewer.userId, accountId, {
          fromLocationId: route.fromLocationId,
          toLocationId: route.toLocationId,
          fromStoreId: route.fromStoreId,
          toStoreId: route.toStoreId,
        }).catch(rethrowAsGraphqlError);
      },
    }),
    storeLocations: t.field({
      type: [StoreLocationType],
      description: 'Screen 44: a store’s locations in priority order.',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listStoreLocations(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    storeInventorySettings: t.field({
      type: StoreInventorySettingsType,
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return findStoreInventorySettings(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    inventoryMovements: t.field({
      type: [InventoryMovementType],
      description: 'A store’s stock history, newest first.',
      authScopes: requireStoreArea('products', 'view'),
      args: {
        storeId: t.arg.id({ required: true }),
        variantId: t.arg.id(),
        locationId: t.arg.id(),
        limit: t.arg.int(),
      },
      resolve: (_root, { storeId, variantId, locationId, limit }, context) => {
        const signedIn = requireViewer(context);
        return listInventoryMovements(signedIn.database, signedIn.viewer.userId, storeId, {
          ...(variantId ? { variantId } : {}),
          ...(locationId ? { locationId } : {}),
          ...(limit ? { limit } : {}),
        }).catch(rethrowAsGraphqlError);
      },
    }),
  }));

  builder.mutationFields((t) => ({
    createLocation: t.field({
      type: LocationType,
      authScopes: requireAccountWarehouses('edit'),
      args: {
        accountId: t.arg.id({ required: true }),
        input: t.arg({ type: LocationInputType, required: true }),
      },
      resolve: (_root, { accountId, input }, context) => {
        return runAccountAudited(
          context,
          (client, userId) => createLocation(client, userId, accountId, removeNullFields(input)),
          (created) => ({
            accountId,
            action: 'inventory.locationCreated',
            details: { locationName: created.location.name },
          }),
        );
      },
    }),
    updateLocation: t.field({
      type: LocationType,
      authScopes: requireAccountWarehouses('edit'),
      args: {
        accountId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        input: t.arg({ type: LocationInputType, required: true }),
      },
      resolve: (_root, { accountId, id, input }, context) => {
        const signedIn = requireViewer(context);
        return updateLocation(
          signedIn.database,
          signedIn.viewer.userId,
          accountId,
          id,
          removeNullFields(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    setLocationArchived: t.field({
      type: LocationType,
      authScopes: requireAccountWarehouses('edit'),
      args: {
        accountId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        archived: t.arg.boolean({ required: true }),
      },
      resolve: (_root, { accountId, id, archived }, context) => {
        return runAccountAudited(
          context,
          (client, userId) => setLocationArchived(client, userId, accountId, id, archived),
          (summary) => ({
            accountId,
            storeIds: summary.stores.map((share) => share.link.storeId),
            action: archived ? 'inventory.locationArchived' : 'inventory.locationRestored',
            details: { locationName: summary.location.name },
          }),
        );
      },
    }),
    linkStoreLocation: t.field({
      type: [StoreLocationType],
      authScopes: requireStoreArea('settings', 'edit'),
      args: { storeId: t.arg.id({ required: true }), locationId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, locationId }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (client, userId) => linkStoreLocation(client, userId, storeId, locationId),
          (linked) => ({
            action: 'inventory.locationLinked',
            details: { locationName: readStoreLocationName(linked, locationId) },
          }),
        );
      },
    }),
    createStoreLocation: t.field({
      type: [StoreLocationType],
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: LocationInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (client, userId) => createStoreLocation(client, userId, storeId, removeNullFields(input)),
          () => ({ action: 'inventory.locationCreated', details: { locationName: input.name } }),
        );
      },
    }),
    updateStoreLocation: t.field({
      type: [StoreLocationType],
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        locationId: t.arg.id({ required: true }),
        input: t.arg({ type: LocationLinkInputType, required: true }),
      },
      resolve: (_root, { storeId, locationId, input }, context) => {
        const signedIn = requireViewer(context);
        return updateStoreLocation(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          locationId,
          removeNullFields(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    reorderStoreLocations: t.field({
      type: [StoreLocationType],
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        locationIds: t.arg.idList({ required: true }),
      },
      resolve: (_root, { storeId, locationIds }, context) => {
        const signedIn = requireViewer(context);
        return sortStoreLocations(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          locationIds,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    unlinkStoreLocation: t.field({
      type: [StoreLocationType],
      authScopes: requireStoreArea('settings', 'edit'),
      args: { storeId: t.arg.id({ required: true }), locationId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, locationId }, context) => {
        const { kept } = await runStoreAudited(
          context,
          storeId,
          async (client, userId) => {
            const before = await listStoreLocations(client, userId, storeId);
            return {
              name: readStoreLocationName(before, locationId),
              kept: await removeStoreLocation(client, userId, storeId, locationId),
            };
          },
          ({ name }) => ({ action: 'inventory.locationUnlinked', details: { locationName: name } }),
        );
        return kept;
      },
    }),
    saveStoreInventorySettings: t.field({
      type: StoreInventorySettingsType,
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: StoreInventorySettingsInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (client, userId) => saveStoreInventorySettings(client, userId, storeId, input),
          (saved) => ({
            action: 'inventory.settingsChanged',
            details: {
              fulfilmentRule: saved.fulfilmentRule,
              protectOtherStores: saved.protectOtherStores,
            },
          }),
        );
      },
    }),
    adjustInventory: t.field({
      type: InventoryLevelType,
      description: 'Changes a store’s quantity by difference, with a reason kept in the history.',
      authScopes: requireStoreArea('products', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: AdjustmentInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (client, userId) =>
            applyInventoryAdjustment(client, userId, storeId, {
              ...removeNullFields(input),
              locationId: input.locationId,
              variantId: input.variantId,
            }),
          (level) => ({
            action: 'inventory.adjusted',
            details: { delta: input.delta, reason: input.reason, onHand: level.onHand },
          }),
        );
      },
    }),
    createTransfer: t.field({
      type: TransferType,
      description: 'Screen 88: a draft, or sent at once.',
      authScopes: requireAccountWarehouses('edit'),
      args: {
        accountId: t.arg.id({ required: true }),
        input: t.arg({ type: TransferInputType, required: true }),
        send: t.arg.boolean({ required: true }),
      },
      resolve: (_root, { accountId, input, send }, context) => {
        const { lines, ...fields } = removeNullFields(input);
        return runAccountAudited(
          context,
          (client, userId) =>
            createTransfer(
              client,
              userId,
              accountId,
              {
                ...fields,
                fromLocationId: fields.fromLocationId,
                toLocationId: fields.toLocationId,
                fromStoreId: fields.fromStoreId,
                toStoreId: fields.toStoreId,
                lines: lines.map((line) => ({ ...line, variantId: line.variantId })),
              },
              send,
            ),
          (details) => describeTransferEvent(accountId, details),
        );
      },
    }),
    sendTransfer: t.field({
      type: TransferType,
      authScopes: requireAccountWarehouses('edit'),
      args: { accountId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, id }, context) => {
        return runAccountAudited(
          context,
          (client, userId) => sendTransfer(client, userId, accountId, id),
          (details) => describeTransferEvent(accountId, details),
        );
      },
    }),
    receiveTransfer: t.field({
      type: TransferType,
      authScopes: requireAccountWarehouses('edit'),
      args: { accountId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, id }, context) => {
        return runAccountAudited(
          context,
          (client, userId) => markTransferReceived(client, userId, accountId, id),
          (details) => describeTransferEvent(accountId, details),
        );
      },
    }),
    cancelTransfer: t.field({
      type: TransferType,
      authScopes: requireAccountWarehouses('edit'),
      args: { accountId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { accountId, id }, context) => {
        return runAccountAudited(
          context,
          (client, userId) => cancelTransfer(client, userId, accountId, id),
          (details) => describeTransferEvent(accountId, details),
        );
      },
    }),
  }));
}
