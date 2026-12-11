// The account's stock in memory for the admin's jsdom tests (P2-07, P2-08): locations with
// their linked stores, a store's settings, what a route can move, transfers, a store's stock
// rows, products' stock, adjustments and the history.

/** A store's share of a fake location. */
export interface FakeShare {
  storeId: string;
  priority: number;
  fulfilsOnline: boolean;
  pickup: boolean;
  enabled: boolean;
  skuCount: number;
  onHand: number;
  reserved: number;
  available: number;
  incoming: number;
}

/** A location as the fake API keeps it. */
export type FakeLocation = Record<string, unknown> & {
  id: string;
  name: string;
  shared: boolean;
  stores: FakeShare[];
};

/** The fake stock of the account. */
export const fakeInventory: {
  locations: FakeLocation[];
  settings: { fulfilmentRule: string; protectOtherStores: boolean };
  stock: Record<string, unknown>[];
  transfers: Record<string, unknown>[];
  /** Screen 16 rows: `{ locationId, variant, onHand, reserved, incoming, available, status }`. */
  levels: Record<string, unknown>[];
  /** Screens 15 and 18: products' stock. */
  productStock: Record<string, unknown>[];
  /** Screen 11: `{ [locationId]: { stores, skus } }`. */
  locationStock: Record<string, unknown>;
  movements: Record<string, unknown>[];
  /** The adjustments saved, as sent. */
  adjustments: Record<string, unknown>[];
} = {
  locations: [],
  settings: { fulfilmentRule: 'priority', protectOtherStores: true },
  stock: [],
  transfers: [],
  levels: [],
  productStock: [],
  locationStock: {},
  movements: [],
  adjustments: [],
};

let nextId = 0;

/**
 * A store's share of a location with defaults.
 *
 * @param storeId - The store.
 * @param fields - What the test cares about.
 * @returns The share.
 */
export function createFakeShare(storeId: string, fields: Partial<FakeShare> = {}): FakeShare {
  return {
    storeId,
    priority: 1,
    fulfilsOnline: true,
    pickup: false,
    enabled: true,
    skuCount: 0,
    onHand: 0,
    reserved: 0,
    available: 0,
    incoming: 0,
    ...fields,
  };
}

/**
 * A location with defaults for the fields a test does not care about.
 *
 * @param fields - The fields to set.
 * @returns The location.
 */
export function createFakeLocation(fields: Partial<FakeLocation> & { name: string }): FakeLocation {
  nextId += 1;
  return {
    id: `location-${String(nextId)}`,
    kind: 'warehouse',
    shared: true,
    operatorName: null,
    addressLine: null,
    city: 'Amman',
    country: 'JO',
    phone: null,
    capacityUnits: null,
    capacityPercent: null,
    archived: false,
    skuCount: 0,
    onHand: 0,
    incoming: 0,
    stores: [],
    ...fields,
  };
}

/**
 * A store's locations as screen 44 reads them, in priority order.
 *
 * @param storeId - The store.
 * @returns The rows.
 */
function listFakeStoreLocations(storeId: string): Record<string, unknown>[] {
  return fakeInventory.locations
    .flatMap((location) => {
      const share = location.stores.find((store) => store.storeId === storeId);
      return share ? [{ location, share }] : [];
    })
    .sort((a, b) => a.share.priority - b.share.priority)
    .map(({ location, share }) => ({
      locationId: location.id,
      name: location.name,
      kind: location['kind'],
      shared: location.shared,
      operatorName: location['operatorName'],
      city: location['city'],
      country: location['country'],
      archived: location['archived'],
      priority: share.priority,
      fulfilsOnline: share.fulfilsOnline,
      pickup: share.pickup,
      enabled: share.enabled,
      otherStoreIds: location.stores
        .filter((store) => store.storeId !== storeId)
        .map((store) => store.storeId),
    }));
}

/**
 * Finds a location of the fake account.
 *
 * @param id - Its id.
 * @returns The location.
 */
function findFakeLocation(id: unknown): FakeLocation | undefined {
  return fakeInventory.locations.find((location) => location.id === id);
}

/**
 * Answers the inventory operations against the fake account.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response data, or `undefined` for another operation.
 */
export function answerInventoryGraphql(query: string, variables: Record<string, unknown>): unknown {
  const storeId = typeof variables['storeId'] === 'string' ? variables['storeId'] : '';
  const input = (variables['input'] ?? {}) as Record<string, unknown>;
  if (query.includes('query Locations')) return { locations: fakeInventory.locations };
  if (query.includes('query Location('))
    return { location: findFakeLocation(variables['id']) ?? null };
  if (query.includes('mutation CreateLocation') || query.includes('mutation UpdateLocation')) {
    const existing = findFakeLocation(variables['id']);
    const saved = existing
      ? Object.assign(existing, input)
      : createFakeLocation({ ...(input as { name: string }) });
    if (!existing) fakeInventory.locations.push(saved);
    return { [existing ? 'updateLocation' : 'createLocation']: saved };
  }
  if (query.includes('mutation SetLocationArchived')) {
    const location = findFakeLocation(variables['id']);
    if (location) location['archived'] = variables['archived'];
    return { setLocationArchived: location };
  }
  if (query.includes('query StoreLocations')) {
    return {
      storeLocations: listFakeStoreLocations(storeId),
      storeInventorySettings: fakeInventory.settings,
    };
  }
  if (query.includes('mutation LinkStoreLocation')) {
    const location = findFakeLocation(variables['locationId']);
    const last = listFakeStoreLocations(storeId).length;
    location?.stores.push(createFakeShare(storeId, { priority: last + 1 }));
    return { linkStoreLocation: listFakeStoreLocations(storeId) };
  }
  if (query.includes('mutation CreateStoreLocation')) {
    const last = listFakeStoreLocations(storeId).length;
    fakeInventory.locations.push(
      createFakeLocation({
        ...(input as { name: string }),
        shared: false,
        stores: [createFakeShare(storeId, { priority: last + 1 })],
      }),
    );
    return { createStoreLocation: listFakeStoreLocations(storeId) };
  }
  if (query.includes('mutation UpdateStoreLocation')) {
    const share = findFakeLocation(variables['locationId'])?.stores.find(
      (store) => store.storeId === storeId,
    );
    if (share) Object.assign(share, input);
    return { updateStoreLocation: listFakeStoreLocations(storeId) };
  }
  if (query.includes('mutation ReorderStoreLocations')) {
    (variables['locationIds'] as string[]).forEach((id, index) => {
      const share = findFakeLocation(id)?.stores.find((store) => store.storeId === storeId);
      if (share) share.priority = index + 1;
    });
    return { reorderStoreLocations: listFakeStoreLocations(storeId) };
  }
  if (query.includes('mutation UnlinkStoreLocation')) {
    const location = findFakeLocation(variables['locationId']);
    if (location) location.stores = location.stores.filter((store) => store.storeId !== storeId);
    return { unlinkStoreLocation: listFakeStoreLocations(storeId) };
  }
  if (query.includes('mutation SaveStoreInventorySettings')) {
    fakeInventory.settings = input as typeof fakeInventory.settings;
    return { saveStoreInventorySettings: fakeInventory.settings };
  }
  if (query.includes('query Transfers')) return { transfers: fakeInventory.transfers };
  if (query.includes('query TransferStock')) return { transferStock: fakeInventory.stock };
  if (query.includes('mutation CreateTransfer')) {
    const lines = input['lines'] as { variantId: string; quantity: number }[];
    const transfer = {
      ...input,
      id: `transfer-${String(fakeInventory.transfers.length + 1)}`,
      number: 1001 + fakeInventory.transfers.length,
      status: variables['send'] ? 'in_transit' : 'draft',
      note: null,
      units: lines.reduce((total, line) => total + line.quantity, 0),
      createdAt: '2026-12-11T10:00:00.000Z',
      sentAt: null,
      receivedAt: null,
      lines: lines.map((line, position) => ({
        position,
        quantity: line.quantity,
        fromVariantId: line.variantId,
        variant: null,
      })),
    };
    fakeInventory.transfers.unshift(transfer);
    return { createTransfer: transfer };
  }
  const stockAnswer = answerStockGraphql(query, variables, storeId);
  if (stockAnswer !== undefined) return stockAnswer;
  for (const [operation, status] of [
    ['SendTransfer', 'in_transit'],
    ['ReceiveTransfer', 'received'],
    ['CancelTransfer', 'cancelled'],
  ] as const) {
    if (query.includes(`mutation ${operation}`)) {
      const transfer = fakeInventory.transfers.find((item) => item['id'] === variables['id']);
      if (transfer) transfer['status'] = status;
      const field = `${operation.charAt(0).toLowerCase()}${operation.slice(1)}`;
      return { [field]: transfer };
    }
  }
  return undefined;
}

/**
 * Answers the stock operations of P2-08 (screens 11, 15, 16, 18).
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @param storeId - The store asked about.
 * @returns The response data, or `undefined` for another operation.
 */
function answerStockGraphql(
  query: string,
  variables: Record<string, unknown>,
  storeId: string,
): unknown {
  if (query.includes('query StoreStockLocations')) {
    return {
      storeStockLocations: fakeInventory.locations.flatMap((location) => {
        const share = location.stores.find((store) => store.storeId === storeId);
        if (!share) return [];
        return [
          {
            onHand: share.onHand,
            skuCount: share.skuCount,
            location: {
              locationId: location.id,
              name: location.name,
              kind: location['kind'],
              shared: location.shared,
              otherStoreIds: location.stores
                .filter((store) => store.storeId !== storeId)
                .map((store) => store.storeId),
            },
          },
        ];
      }),
    };
  }
  if (query.includes('query StoreStock(')) {
    const filter = (variables['filter'] ?? {}) as Record<string, unknown>;
    const search = typeof filter['search'] === 'string' ? filter['search'].toLowerCase() : '';
    const rows = fakeInventory.levels.filter((row) => {
      const variant = row['variant'] as { productTitle: string; sku: string | null };
      return (
        row['locationId'] === filter['locationId'] &&
        (!filter['status'] || row['status'] === filter['status']) &&
        (!filter['lowOnly'] || row['status'] === 'low' || row['status'] === 'out') &&
        (!search ||
          variant.productTitle.toLowerCase().includes(search) ||
          (variant.sku ?? '').toLowerCase().includes(search))
      );
    });
    const offset = Number(variables['offset'] ?? 0);
    const limit = Number(variables['limit'] ?? 50);
    return { storeStock: { total: rows.length, rows: rows.slice(offset, offset + limit) } };
  }
  if (query.includes('query ProductStock')) {
    const ids = (variables['productIds'] ?? []) as string[];
    return {
      productStock: fakeInventory.productStock.filter((row) =>
        ids.includes(row['productId'] as string),
      ),
    };
  }
  if (query.includes('query LocationStock')) {
    return {
      locationStock: fakeInventory.locationStock[variables['locationId'] as string] ?? {
        stores: [],
        skus: [],
      },
    };
  }
  if (query.includes('query InventoryMovements')) {
    return { inventoryMovements: fakeInventory.movements };
  }
  if (query.includes('mutation AdjustInventory')) {
    const input = (variables['input'] ?? {}) as Record<string, unknown>;
    fakeInventory.adjustments.push(input);
    const row = fakeInventory.levels.find(
      (level) =>
        level['locationId'] === input['locationId'] &&
        (level['variant'] as { id: string }).id === input['variantId'],
    );
    if (row) {
      row['onHand'] = Number(row['onHand']) + Number(input['delta']);
      row['available'] = Number(row['available']) + Number(input['delta']);
    }
    return {
      adjustInventory: { onHand: row?.['onHand'] ?? 0, available: row?.['available'] ?? 0 },
    };
  }
  return undefined;
}
