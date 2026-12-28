/**
 * The shipping module's services (P4-03c, screens 42 and 121): a store's zones with their
 * rates, under its general profile (created with the first zone). Read by those who may view
 * the store's settings, changed by those who may edit them. A zone saves whole: its rates are
 * replaced in the same transaction.
 * @module shipping
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { asc, eq, inArray, ne } from 'drizzle-orm';
import { findAppListing } from '../apps/index.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import { MAX_MINOR_AMOUNT } from '../stores/index.ts';
import { ShippingError } from './errors.ts';
import {
  MAX_SHIPPING_ZONES,
  findShippingZoneOverlap,
  parseShippingZoneInput,
  type ShippingRateRule,
  type ShippingZoneInput,
  type ShippingZoneRule,
} from './rules.ts';
import { shippingProfiles, shippingRates, shippingZones } from './schema.ts';

/** A saved rate. */
export interface ShippingRateRecord extends ShippingRateRule {
  readonly id: string;
}

/** A saved zone with its rates, as screens 42 and 121 show it. */
export interface ShippingZoneRecord extends Omit<ShippingZoneRule, 'rates'> {
  readonly id: string;
  readonly rates: readonly ShippingRateRecord[];
}

/** Cash on delivery in a zone (screen 42's second card). */
export interface ShippingZoneCodInput {
  readonly codEnabled: boolean;
  /** In minor units. */
  readonly codFee: number;
}

type ZoneRow = typeof shippingZones.$inferSelect;
type RateRow = typeof shippingRates.$inferSelect;

/**
 * Checks the person's access to the store's settings.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see resolveStoreAreaScope - the access check.
 */
export async function requireShippingAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new ShippingError(scope);
  return scope;
}

/**
 * Describes a zone row with its rate rows.
 *
 * @param zone - The zone.
 * @param rates - Its rates, in order.
 * @returns The record.
 */
function describeShippingZone(zone: ZoneRow, rates: readonly RateRow[]): ShippingZoneRecord {
  return {
    id: zone.id,
    name: zone.name,
    countries: zone.countries,
    regions: zone.regions,
    restOfWorld: zone.restOfWorld,
    codEnabled: zone.codEnabled,
    codFee: zone.codFee,
    rates: rates.map((rate) => ({
      id: rate.id,
      name: rate.name,
      minDays: rate.minDays,
      maxDays: rate.maxDays,
      price: rate.price,
      minSubtotal: rate.minSubtotal,
      maxSubtotal: rate.maxSubtotal,
      regions: rate.regions,
      cutoff: rate.cutoff,
      codAllowed: rate.codAllowed,
      carrier:
        rate.carrierAppId && rate.carrierService
          ? {
              appId: rate.carrierAppId,
              service: rate.carrierService,
              fallbackPrice: rate.carrierFallbackPrice,
            }
          : null,
    })),
  };
}

/**
 * Reads zones with their rates, in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @param zoneIds - Only these zones, or every zone.
 * @returns The records, in order.
 */
async function readShippingZoneRecords(
  tx: TenantTransaction,
  zoneIds?: readonly string[],
): Promise<ShippingZoneRecord[]> {
  const zones = await tx
    .select()
    .from(shippingZones)
    .where(zoneIds ? inArray(shippingZones.id, [...zoneIds]) : undefined)
    .orderBy(asc(shippingZones.position), asc(shippingZones.createdAt));
  if (zones.length === 0) return [];
  const rates = await tx
    .select()
    .from(shippingRates)
    .where(
      inArray(
        shippingRates.zoneId,
        zones.map((zone) => zone.id),
      ),
    )
    .orderBy(asc(shippingRates.position));
  return zones.map((zone) =>
    describeShippingZone(
      zone,
      rates.filter((rate) => rate.zoneId === zone.id),
    ),
  );
}

/**
 * Reads one zone of the store, or refuses.
 *
 * @param tx - The store's transaction.
 * @param zoneId - The zone.
 * @returns The record.
 * @throws ShippingError `NOT_FOUND`.
 */
async function requireShippingZone(
  tx: TenantTransaction,
  zoneId: string,
): Promise<ShippingZoneRecord> {
  const [zone] = await readShippingZoneRecords(tx, [zoneId]);
  if (!zone) throw new ShippingError('NOT_FOUND');
  return zone;
}

/**
 * Reads the store's general profile, creating it with the first zone.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns The profile's id.
 */
async function ensureDefaultShippingProfile(
  tx: TenantTransaction,
  storeId: string,
): Promise<string> {
  const [inserted] = await tx
    .insert(shippingProfiles)
    .values({ storeId, isDefault: true })
    .onConflictDoNothing()
    .returning({ id: shippingProfiles.id });
  if (inserted) return inserted.id;
  const [existing] = await tx
    .select({ id: shippingProfiles.id })
    .from(shippingProfiles)
    .where(eq(shippingProfiles.isDefault, true));
  if (!existing) throw new Error('The default shipping profile is missing.');
  return existing.id;
}

/**
 * Lists the store's shipping zones with their rates (screen 42).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The zones, in order.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listShippingZones(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<ShippingZoneRecord[]> {
  const scope = await requireShippingAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => readShippingZoneRecords(tx));
}

/**
 * Reads the store's zones with their rates for a shopper's cart or checkout (P4-04, P4-05):
 * no person, the store's own context, so only the checkout's server calls it.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns The zones, in order.
 * @see selectShippingZone - the zone for an address.
 */
export async function readCheckoutShippingZones(
  client: DatabaseClient,
  storeId: string,
): Promise<ShippingZoneRecord[]> {
  return runInTenantContext(client, { storeId }, (tx) => readShippingZoneRecords(tx));
}

/**
 * Saves a zone whole (screen 121): a new one without an id, at the end; a saved one keeps its
 * place, and its rates are replaced. No destination may be covered by another zone, a store
 * has one rest-of-countries zone and at most 50 zones.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param zoneId - The zone, or `null` for a new one.
 * @param input - The zone with its rates.
 * @returns The saved zone.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `LIMIT_REACHED`, `VALIDATION`
 *   naming the field (`countries`, `regions`, `restOfWorld`, `rates.1.price`…).
 * @see parseShippingZoneInput - the input's rules.
 */
export async function saveShippingZone(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  zoneId: string | null,
  input: ShippingZoneInput,
): Promise<ShippingZoneRecord> {
  const scope = await requireShippingAccess(client, userId, storeId, 'edit');
  const zone = parseShippingZoneInput(input);
  zone.rates.forEach((rate, index) => {
    // A live rate's app is one of the catalog's shipping apps.
    if (rate.carrier && findAppListing(rate.carrier.appId)?.category !== 'shipping') {
      throw new ShippingError('VALIDATION', `rates.${String(index)}.carrier`);
    }
  });
  return runInTenantContext(client, scope.context, async (tx) => {
    if (zoneId) await requireShippingZone(tx, zoneId);
    const profileId = await ensureDefaultShippingProfile(tx, storeId);
    const others = await tx
      .select()
      .from(shippingZones)
      .where(zoneId ? ne(shippingZones.id, zoneId) : undefined);
    if (!zoneId && others.length >= MAX_SHIPPING_ZONES) throw new ShippingError('LIMIT_REACHED');
    if (zone.restOfWorld && others.some((other) => other.restOfWorld)) {
      throw new ShippingError('VALIDATION', 'restOfWorld');
    }
    const shared = findShippingZoneOverlap(zone, others);
    if (shared)
      throw new ShippingError('VALIDATION', shared.includes('-') ? 'regions' : 'countries');
    const values = {
      name: zone.name,
      countries: [...zone.countries],
      regions: [...zone.regions],
      restOfWorld: zone.restOfWorld,
      codEnabled: zone.codEnabled,
      codFee: zone.codFee,
      updatedAt: new Date(),
    };
    let id = zoneId;
    if (id) {
      await tx.update(shippingZones).set(values).where(eq(shippingZones.id, id));
      await tx.delete(shippingRates).where(eq(shippingRates.zoneId, id));
    } else {
      const position = Math.max(-1, ...others.map((other) => other.position)) + 1;
      const [created] = await tx
        .insert(shippingZones)
        .values({ storeId, profileId, position, ...values })
        .returning({ id: shippingZones.id });
      id = created?.id ?? null;
    }
    if (!id) throw new Error('The shipping zone was not saved.');
    const savedZoneId = id;
    await tx.insert(shippingRates).values(
      zone.rates.map(({ carrier, ...rate }, position) => ({
        storeId,
        zoneId: savedZoneId,
        position,
        ...rate,
        regions: [...rate.regions],
        carrierAppId: carrier?.appId ?? null,
        carrierService: carrier?.service ?? null,
        carrierFallbackPrice: carrier?.fallbackPrice ?? null,
      })),
    );
    return requireShippingZone(tx, savedZoneId);
  });
}

/**
 * Turns cash on delivery on or off in a zone and sets its fee (screen 42's second card).
 *
 * @param client - The database client.
 * @param userId - Who changes it (needs settings: edit).
 * @param storeId - The store.
 * @param zoneId - The zone.
 * @param input - On or off, and the fee in minor units.
 * @returns The zone.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`codFee`).
 */
export async function updateShippingZoneCod(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  zoneId: string,
  input: ShippingZoneCodInput,
): Promise<ShippingZoneRecord> {
  const scope = await requireShippingAccess(client, userId, storeId, 'edit');
  if (!Number.isSafeInteger(input.codFee) || input.codFee < 0 || input.codFee > MAX_MINOR_AMOUNT) {
    throw new ShippingError('VALIDATION', 'codFee');
  }
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireShippingZone(tx, zoneId);
    await tx
      .update(shippingZones)
      .set({ codEnabled: input.codEnabled, codFee: input.codFee, updatedAt: new Date() })
      .where(eq(shippingZones.id, zoneId));
    return requireShippingZone(tx, zoneId);
  });
}

/**
 * Deletes a zone with its rates. Orders keep the rate's name and amount they copied (P4-05).
 *
 * @param client - The database client.
 * @param userId - Who deletes it (needs settings: edit).
 * @param storeId - The store.
 * @param zoneId - The zone.
 * @returns The deleted zone, for the audit log.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteShippingZone(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  zoneId: string,
): Promise<ShippingZoneRecord> {
  const scope = await requireShippingAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const zone = await requireShippingZone(tx, zoneId);
    await tx.delete(shippingZones).where(eq(shippingZones.id, zoneId));
    return zone;
  });
}
