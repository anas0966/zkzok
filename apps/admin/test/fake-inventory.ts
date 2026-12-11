// The account's stock in memory for the admin's jsdom tests (P2-07): locations with their
// linked stores, a store's settings, what a route can move, and transfers.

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
} = {
  locations: [],
  settings: { fulfilmentRule: 'priority', protectOtherStores: true },
  stock: [],
  transfers: [],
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
