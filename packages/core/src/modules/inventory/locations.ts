/**
 * Locations of the inventory module (P2-07, screens 11, 44, 87): the account's warehouses,
 * shops and third parties, their links to stores (priority, online orders, pickup), the
 * totals each shows, and each store's inventory settings.
 * @module inventory
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, count, eq, inArray, isNull, max, sql, sum } from 'drizzle-orm';
import { hasRoomInPlan, readStorePlanLimits } from '../../plan-limits.ts';
import { z } from 'zod';
import type { StoreAreaReach } from '../permissions/index.ts';
import {
  InventoryError,
  canReachStore,
  parseInventoryInput,
  requireStoreInventoryAccess,
  requireWarehouseReach,
  type Location,
  type LocationStore,
  type StoreInventorySettings,
} from './access.ts';
import {
  IDS,
  LOCATION_INPUT,
  LOCATION_LINK_INPUT,
  STORE_INVENTORY_SETTINGS_INPUT,
  type LocationInput,
  type LocationLinkInput,
  type StoreInventorySettingsInput,
} from './inputs.ts';
import { inventoryLevels, locations, locationStores, storeInventorySettings } from './schema.ts';

/** A store's share of a location: its link settings and its quantities there. */
export interface LocationStoreShare {
  readonly link: LocationStore;
  readonly skuCount: number;
  readonly onHand: number;
  readonly reserved: number;
  readonly incoming: number;
}

/** A location with its totals over the stores the person reaches (screens 11, 87). */
export interface LocationSummary {
  readonly location: Location;
  readonly skuCount: number;
  readonly onHand: number;
  readonly incoming: number;
  /** Linked stores in reach, with their shares; other stores stay hidden. */
  readonly stores: LocationStoreShare[];
}

/** A location as one store sees it (screen 44). */
export interface StoreLocation {
  readonly link: LocationStore;
  readonly location: Location;
  /** Other stores linked to it (names are the stores module's), ids only. */
  readonly otherStoreIds: string[];
}

/**
 * Reads locations with their totals, counting only stores within reach.
 *
 * @param tx - The account's transaction.
 * @param reach - The stores the person reaches.
 * @param locationIds - The locations, or all of the account's (visible ones) when omitted.
 * @returns The summaries, by name.
 */
async function readLocationSummaries(
  tx: TenantTransaction,
  reach: StoreAreaReach,
  locationIds?: readonly string[],
): Promise<LocationSummary[]> {
  const rows = await tx
    .select()
    .from(locations)
    .where(locationIds ? inArray(locations.id, [...locationIds]) : undefined)
    .orderBy(asc(locations.name), asc(locations.id));
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [links, shares] = await Promise.all([
    tx
      .select()
      .from(locationStores)
      .where(inArray(locationStores.locationId, ids))
      .orderBy(asc(locationStores.priority)),
    tx
      .select({
        locationId: inventoryLevels.locationId,
        storeId: inventoryLevels.storeId,
        skuCount: sql<number>`count(*) filter (where ${inventoryLevels.onHand} > 0)`.mapWith(
          Number,
        ),
        onHand: sum(inventoryLevels.onHand).mapWith(Number),
        reserved: sum(inventoryLevels.reserved).mapWith(Number),
        incoming: sum(inventoryLevels.incoming).mapWith(Number),
      })
      .from(inventoryLevels)
      .where(inArray(inventoryLevels.locationId, ids))
      .groupBy(inventoryLevels.locationId, inventoryLevels.storeId),
  ]);
  return rows.flatMap((location) => {
    const linked = links.filter((link) => link.locationId === location.id);
    // A private location of a store out of reach is not shown at all.
    if (
      !reach.all &&
      !location.shared &&
      !linked.some((link) => canReachStore(reach, link.storeId))
    ) {
      return [];
    }
    const stores = linked
      .filter((link) => canReachStore(reach, link.storeId))
      .map((link) => {
        const share = shares.find(
          (row) => row.locationId === location.id && row.storeId === link.storeId,
        );
        return {
          link,
          skuCount: share?.skuCount ?? 0,
          onHand: share?.onHand ?? 0,
          reserved: share?.reserved ?? 0,
          incoming: share?.incoming ?? 0,
        };
      });
    return [
      {
        location,
        stores,
        skuCount: stores.reduce((total, store) => total + store.skuCount, 0),
        onHand: stores.reduce((total, store) => total + store.onHand, 0),
        incoming: stores.reduce((total, store) => total + store.incoming, 0),
      },
    ];
  });
}

/**
 * Reads one location the person can see, or refuses.
 *
 * @param tx - The account's transaction.
 * @param reach - The stores the person reaches.
 * @param locationId - The location.
 * @returns Its summary.
 * @throws InventoryError `NOT_FOUND`.
 */
export async function requireLocationSummary(
  tx: TenantTransaction,
  reach: StoreAreaReach,
  locationId: string,
): Promise<LocationSummary> {
  const [summary] = z.uuid().safeParse(locationId).success
    ? await readLocationSummaries(tx, reach, [locationId])
    : [];
  if (!summary) throw new InventoryError('NOT_FOUND');
  return summary;
}

/**
 * Lists the account's locations with their totals (screen 11).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: view in at least one store).
 * @param accountId - The account.
 * @returns The locations, by name; totals count the stores in the person's reach.
 * @throws InventoryError `NOT_FOUND`.
 */
export async function listLocations(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<LocationSummary[]> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'view');
  return runInTenantContext(client, reach.context, (tx) => readLocationSummaries(tx, reach));
}

/**
 * Reads one location with its linked stores (screen 87).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: view).
 * @param accountId - The account.
 * @param locationId - The location.
 * @returns Its summary.
 * @throws InventoryError `NOT_FOUND`.
 */
export async function findLocation(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  locationId: string,
): Promise<LocationSummary> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'view');
  return runInTenantContext(client, reach.context, (tx) =>
    requireLocationSummary(tx, reach, locationId),
  );
}

/**
 * Adds a shared location to the account (screen 11, "Add warehouse").
 *
 * @param client - The database client.
 * @param userId - Who adds it (needs warehouses: edit).
 * @param accountId - The account.
 * @param input - Its name, kind, address and capacity.
 * @returns The location.
 * @throws InventoryError `NOT_FOUND`, `VALIDATION`.
 * @see createStoreLocation - a store's own location (screen 44).
 */
export async function createLocation(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  input: LocationInput,
): Promise<LocationSummary> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  const parsed = parseInventoryInput(LOCATION_INPUT, input);
  return runInTenantContext(client, reach.context, async (tx) => {
    const [created] = await tx
      .insert(locations)
      .values({ ...parsed, accountId, shared: true })
      .returning({ id: locations.id });
    if (!created) throw new Error('Location was not created.');
    return requireLocationSummary(tx, reach, created.id);
  });
}

/**
 * Saves a location's details (screen 87, "Edit").
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs warehouses: edit).
 * @param accountId - The account.
 * @param locationId - The location.
 * @param input - Its name, kind, address and capacity.
 * @returns The location.
 * @throws InventoryError `NOT_FOUND`, `VALIDATION`.
 */
export async function updateLocation(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  locationId: string,
  input: LocationInput,
): Promise<LocationSummary> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  const parsed = parseInventoryInput(LOCATION_INPUT, input);
  return runInTenantContext(client, reach.context, async (tx) => {
    await requireLocationSummary(tx, reach, locationId);
    await tx
      .update(locations)
      .set({ ...parsed, updatedAt: new Date() })
      .where(eq(locations.id, locationId));
    return requireLocationSummary(tx, reach, locationId);
  });
}

/**
 * Archives a location (it stops taking stock) or brings it back. One holding stock cannot
 * be archived.
 *
 * @param client - The database client.
 * @param userId - Who changes it (needs warehouses: edit).
 * @param accountId - The account.
 * @param locationId - The location.
 * @param archived - Archive, or bring back.
 * @returns The location.
 * @throws InventoryError `NOT_FOUND`, `INVALID_STATE` (stock left there).
 */
export async function setLocationArchived(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  locationId: string,
  archived: boolean,
): Promise<LocationSummary> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  return runInTenantContext(client, reach.context, async (tx) => {
    await requireLocationSummary(tx, reach, locationId);
    if (archived) {
      const [held] = await tx
        .select({ units: sum(inventoryLevels.onHand).mapWith(Number) })
        .from(inventoryLevels)
        .where(eq(inventoryLevels.locationId, locationId));
      if ((held?.units ?? 0) > 0) throw new InventoryError('INVALID_STATE', 'stock');
    }
    await tx
      .update(locations)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(locations.id, locationId));
    return requireLocationSummary(tx, reach, locationId);
  });
}

/**
 * Reads a store's locations in priority order (screen 44).
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns Its linked locations.
 */
export async function readStoreLocations(
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreLocation[]> {
  const links = await tx
    .select({ link: locationStores, location: locations })
    .from(locationStores)
    .innerJoin(locations, eq(locations.id, locationStores.locationId))
    .where(eq(locationStores.storeId, storeId))
    .orderBy(asc(locationStores.priority));
  if (links.length === 0) return [];
  const others = await tx
    .select({ locationId: locationStores.locationId, storeId: locationStores.storeId })
    .from(locationStores)
    .where(
      inArray(
        locationStores.locationId,
        links.map((row) => row.location.id),
      ),
    );
  return links.map(({ link, location }) => ({
    link,
    location,
    otherStoreIds: others
      .filter((row) => row.locationId === location.id && row.storeId !== storeId)
      .map((row) => row.storeId),
  }));
}

/**
 * Lists a store's locations in priority order (screen 44).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view in the store).
 * @param storeId - The store.
 * @returns Its locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listStoreLocations(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreLocation[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'view');
  return runInTenantContext(client, scope.context, (tx) => readStoreLocations(tx, storeId));
}

/**
 * Counts the locations linked to a store: what its plan's location limit counts (P5-12).
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns How many.
 */
export async function countStoreLocations(tx: TenantTransaction, storeId: string): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(locationStores)
    .where(eq(locationStores.storeId, storeId));
  return row?.total ?? 0;
}

/**
 * Links a location to a store, last in priority. A private location serves one store only.
 *
 * @param tx - The store's transaction.
 * @param accountId - The account.
 * @param storeId - The store.
 * @param location - The location.
 * @returns Nothing.
 * @throws InventoryError `INVALID_STATE` (archived, or another store's private location).
 */
async function addStoreLink(
  tx: TenantTransaction,
  accountId: string,
  storeId: string,
  location: Location,
): Promise<void> {
  if (location.archivedAt) throw new InventoryError('INVALID_STATE', 'locationId');
  const linked = await tx
    .select({ storeId: locationStores.storeId })
    .from(locationStores)
    .where(eq(locationStores.locationId, location.id));
  if (linked.some((row) => row.storeId === storeId)) return;
  if (!location.shared && linked.length > 0) {
    throw new InventoryError('INVALID_STATE', 'locationId');
  }
  // The store's plan must have room for one more location (P5-12).
  const limits = await readStorePlanLimits(tx, storeId);
  if (!hasRoomInPlan(limits.locations, await countStoreLocations(tx, storeId))) {
    throw new InventoryError('PLAN_LIMIT', 'locationId');
  }
  const [last] = await tx
    .select({ priority: max(locationStores.priority) })
    .from(locationStores)
    .where(eq(locationStores.storeId, storeId));
  await tx.insert(locationStores).values({
    accountId,
    storeId,
    locationId: location.id,
    priority: (last?.priority ?? 0) + 1,
  });
}

/**
 * Checks a change to which locations a store uses (linking, unlinking): the person must edit
 * the store's settings, and the location id must be well formed.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param locationId - The location.
 * @returns The store's access and the location id.
 * @throws InventoryError `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see linkStoreLocation - linking.
 * @see removeStoreLocation - unlinking.
 */
async function readStoreLocationChange(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  locationId: string,
) {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'edit');
  return { scope, id: parseInventoryInput(z.uuid(), locationId) };
}

/**
 * Links one of the account's shared locations to a store (screen 44, "Link shared
 * warehouse"; screen 87, "Link store").
 *
 * @param client - The database client.
 * @param userId - Who links it (needs settings: edit in the store).
 * @param storeId - The store.
 * @param locationId - The location (of the store's account).
 * @returns The store's locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`.
 * @see removeStoreLocation - the way back.
 */
export async function linkStoreLocation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  locationId: string,
): Promise<StoreLocation[]> {
  const { scope, id } = await readStoreLocationChange(client, userId, storeId, locationId);
  return runInTenantContext(client, scope.context, async (tx) => {
    const [location] = await tx.select().from(locations).where(eq(locations.id, id));
    if (!location) throw new InventoryError('NOT_FOUND');
    await addStoreLink(tx, scope.context.accountId, storeId, location);
    return readStoreLocations(tx, storeId);
  });
}

/**
 * Adds a location of the store's own (screen 44, "Add location"), linked to it.
 *
 * @param client - The database client.
 * @param userId - Who adds it (needs settings: edit in the store).
 * @param storeId - The store.
 * @param input - Its name, kind, address and capacity.
 * @returns The store's locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see createLocation - a shared one.
 */
export async function createStoreLocation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: LocationInput,
): Promise<StoreLocation[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'edit');
  const parsed = parseInventoryInput(LOCATION_INPUT, input);
  return runInTenantContext(client, scope.context, async (tx) => {
    const [created] = await tx
      .insert(locations)
      .values({ ...parsed, accountId: scope.context.accountId, shared: false })
      .returning();
    if (!created) throw new Error('Location was not created.');
    await addStoreLink(tx, scope.context.accountId, storeId, created);
    return readStoreLocations(tx, storeId);
  });
}

/**
 * Changes a store's settings for one of its locations: online orders, pickup, enabled.
 *
 * @param client - The database client.
 * @param userId - Who changes them (needs settings: edit in the store).
 * @param storeId - The store.
 * @param locationId - The linked location.
 * @param input - The settings to change.
 * @returns The store's locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function updateStoreLocation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  locationId: string,
  input: LocationLinkInput,
): Promise<StoreLocation[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'edit');
  const parsed = parseInventoryInput(LOCATION_LINK_INPUT, input);
  const id = parseInventoryInput(z.uuid(), locationId);
  return runInTenantContext(client, scope.context, async (tx) => {
    const changed = await tx
      .update(locationStores)
      .set(parsed)
      .where(and(eq(locationStores.storeId, storeId), eq(locationStores.locationId, id)))
      .returning({ id: locationStores.locationId });
    if (changed.length === 0) throw new InventoryError('NOT_FOUND');
    return readStoreLocations(tx, storeId);
  });
}

/**
 * Orders a store's locations: the first fulfils its online orders first (screen 44's drag).
 *
 * @param client - The database client.
 * @param userId - Who orders them (needs settings: edit in the store).
 * @param storeId - The store.
 * @param locationIds - Every linked location, in the new order.
 * @returns The store's locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (not exactly
 *   its locations).
 */
export async function sortStoreLocations(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  locationIds: readonly string[],
): Promise<StoreLocation[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'edit');
  const ids = parseInventoryInput(IDS, locationIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const current = await readStoreLocations(tx, storeId);
    const known = new Set(current.map((row) => row.location.id));
    if (
      ids.length !== known.size ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !known.has(id))
    ) {
      throw new InventoryError('VALIDATION', 'locationIds');
    }
    for (const [index, locationId] of ids.entries()) {
      await tx
        .update(locationStores)
        .set({ priority: index + 1 })
        .where(and(eq(locationStores.storeId, storeId), eq(locationStores.locationId, locationId)));
    }
    return readStoreLocations(tx, storeId);
  });
}

/**
 * Unlinks a location from a store. Refused while the store holds stock there, so no
 * quantity is lost.
 *
 * @param client - The database client.
 * @param userId - Who unlinks it (needs settings: edit in the store).
 * @param storeId - The store.
 * @param locationId - The linked location.
 * @returns The store's locations.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE` (stock there).
 */
export async function removeStoreLocation(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  locationId: string,
): Promise<StoreLocation[]> {
  const { scope, id } = await readStoreLocationChange(client, userId, storeId, locationId);
  return runInTenantContext(client, scope.context, async (tx) => {
    const [held] = await tx
      .select({
        units: sum(inventoryLevels.onHand).mapWith(Number),
        incoming: sum(inventoryLevels.incoming).mapWith(Number),
      })
      .from(inventoryLevels)
      .where(and(eq(inventoryLevels.storeId, storeId), eq(inventoryLevels.locationId, id)));
    if ((held?.units ?? 0) > 0 || (held?.incoming ?? 0) > 0) {
      throw new InventoryError('INVALID_STATE', 'stock');
    }
    const removed = await tx
      .delete(locationStores)
      .where(and(eq(locationStores.storeId, storeId), eq(locationStores.locationId, id)))
      .returning({ priority: locationStores.priority });
    if (removed.length === 0) throw new InventoryError('NOT_FOUND');
    // Close the gap so priorities stay 1, 2, 3…
    await tx
      .update(locationStores)
      .set({ priority: sql`${locationStores.priority} - 1` })
      .where(
        and(
          eq(locationStores.storeId, storeId),
          sql`${locationStores.priority} > ${removed[0]?.priority ?? 0}`,
        ),
      );
    return readStoreLocations(tx, storeId);
  });
}

/** A store's settings before it saves any: by priority, protecting other stores. */
const DEFAULT_STORE_SETTINGS = { fulfilmentRule: 'priority', protectOtherStores: true } as const;

/**
 * Reads a store's inventory settings (screen 44), with defaults before the first save.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view in the store).
 * @param storeId - The store.
 * @returns The settings.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findStoreInventorySettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<Pick<StoreInventorySettings, 'fulfilmentRule' | 'protectOtherStores'>> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'view');
  const [saved] = await runInTenantContext(client, scope.context, (tx) =>
    tx.select().from(storeInventorySettings).where(eq(storeInventorySettings.storeId, storeId)),
  );
  return saved ?? DEFAULT_STORE_SETTINGS;
}

/**
 * Saves a store's inventory settings (screen 44).
 *
 * @param client - The database client.
 * @param userId - Who saves them (needs settings: edit in the store).
 * @param storeId - The store.
 * @param input - The fulfilment rule and whether other stores' stock is protected.
 * @returns The saved settings.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function saveStoreInventorySettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: StoreInventorySettingsInput,
): Promise<StoreInventorySettings> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'settings', 'edit');
  const parsed = parseInventoryInput(STORE_INVENTORY_SETTINGS_INPUT, input);
  const [saved] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .insert(storeInventorySettings)
      .values({ storeId, ...parsed })
      .onConflictDoUpdate({
        target: storeInventorySettings.storeId,
        set: { ...parsed, updatedAt: new Date() },
      })
      .returning(),
  );
  if (!saved) throw new Error('Settings were not saved.');
  return saved;
}

/**
 * The store's linked locations that are not archived, for its quantities.
 *
 * @param tx - The account's or store's transaction.
 * @param storeId - The store.
 * @param locationIds - Locations to check.
 * @returns The ids among them that the store may hold stock in.
 */
export async function listStockLocationIds(
  tx: TenantTransaction,
  storeId: string,
  locationIds: readonly string[],
): Promise<Set<string>> {
  if (locationIds.length === 0) return new Set();
  const rows = await tx
    .select({ id: locationStores.locationId })
    .from(locationStores)
    .innerJoin(locations, eq(locations.id, locationStores.locationId))
    .where(
      and(
        eq(locationStores.storeId, storeId),
        inArray(locationStores.locationId, [...locationIds]),
        isNull(locations.archivedAt),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** Where a store location is, as a carrier picks up from it (P5-08). */
export interface StockLocationAddress {
  readonly name: string;
  readonly country: string;
  readonly city: string | null;
  readonly addressLine: string | null;
}

/**
 * Reads a store location's address, for a label bought from a carrier (P5-08). No access
 * check: the caller's module checks its own area.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param locationId - The location.
 * @returns Its name and address, or `null` when it is not one of the store's in use.
 * @see listStockLocationIds - the same link.
 */
export async function readStockLocationAddress(
  tx: TenantTransaction,
  storeId: string,
  locationId: string,
): Promise<StockLocationAddress | null> {
  const [row] = await tx
    .select({
      name: locations.name,
      country: locations.country,
      city: locations.city,
      addressLine: locations.addressLine,
    })
    .from(locationStores)
    .innerJoin(locations, eq(locations.id, locationStores.locationId))
    .where(
      and(
        eq(locationStores.storeId, storeId),
        eq(locationStores.locationId, locationId),
        isNull(locations.archivedAt),
      ),
    );
  return row ?? null;
}

/** A store location with the units of some variants on hand there. */
export interface LocationOnHand {
  readonly locationId: string;
  readonly name: string;
  /** Units on hand per variant; a variant with no level there is absent. */
  readonly onHand: ReadonlyMap<string, number>;
}

/**
 * Reads, for each of the store's locations still in use (priority order), the units of the
 * given variants on hand there: where an order can ship from (P4-07, screen 57). No access check:
 * the caller's module checks its own area.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param variantIds - The variants.
 * @returns The locations with their units.
 * @see readStoreLocations - the store's locations.
 */
export async function readVariantsOnHandByLocation(
  tx: TenantTransaction,
  storeId: string,
  variantIds: readonly string[],
): Promise<LocationOnHand[]> {
  const linked = (await readStoreLocations(tx, storeId)).filter(
    (row) => row.location.archivedAt === null,
  );
  const levels =
    variantIds.length === 0 || linked.length === 0
      ? []
      : await tx
          .select({
            locationId: inventoryLevels.locationId,
            variantId: inventoryLevels.variantId,
            onHand: inventoryLevels.onHand,
          })
          .from(inventoryLevels)
          .where(
            and(
              inArray(
                inventoryLevels.locationId,
                linked.map((row) => row.location.id),
              ),
              inArray(inventoryLevels.variantId, [...variantIds]),
            ),
          );
  return linked.map((row) => ({
    locationId: row.location.id,
    name: row.location.name,
    onHand: new Map(
      levels
        .filter((level) => level.locationId === row.location.id)
        .map((level) => [level.variantId, level.onHand]),
    ),
  }));
}
