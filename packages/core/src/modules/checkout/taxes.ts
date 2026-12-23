/**
 * A store's taxes (P4-03d, screen 43): a tax region per country, and how the tax is
 * calculated. Read by those who may view the store's settings, changed by those who may edit
 * them. The checkout (P4-05) charges them with `selectTaxRegion` and `calculateTaxAmount`.
 * @module checkout
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, eq, ne } from 'drizzle-orm';
import { CheckoutError } from './errors.ts';
import { requireCheckoutSettingsAccess } from './settings.ts';
import { storeTaxRegions, storeTaxSettings } from './schema.ts';
import {
  describeTaxRegionStatus,
  parseTaxRegionInput,
  type TaxRegionInput,
  type TaxRegionRule,
  type TaxRegionStatus,
} from './tax-rules.ts';

/** A saved tax region, with whether it collects. */
export interface TaxRegionRecord extends TaxRegionRule {
  readonly id: string;
  readonly status: TaxRegionStatus;
}

/** How the store's taxes are calculated (screen 43's "Calculation"). */
export interface TaxSettings {
  readonly pricesIncludeTax: boolean;
  readonly chargeTaxOnShipping: boolean;
}

type TaxRegionRow = typeof storeTaxRegions.$inferSelect;

/** The tax settings of a store that never saved them: prices include tax, as is usual. */
const TAX_DEFAULTS: TaxSettings = { pricesIncludeTax: true, chargeTaxOnShipping: true };

/**
 * Describes a tax region row.
 *
 * @param row - The row.
 * @returns The record, with its status.
 */
function describeTaxRegion(row: TaxRegionRow): TaxRegionRecord {
  return {
    id: row.id,
    country: row.country,
    taxName: row.taxName,
    rateBasisPoints: row.rateBasisPoints,
    registrationNumber: row.registrationNumber,
    status: describeTaxRegionStatus(row),
  };
}

/**
 * Reads one tax region of the store, or refuses.
 *
 * @param tx - The store's transaction.
 * @param regionId - The region.
 * @returns The row.
 * @throws CheckoutError `NOT_FOUND`.
 */
async function requireTaxRegionRow(tx: TenantTransaction, regionId: string): Promise<TaxRegionRow> {
  const [row] = await tx.select().from(storeTaxRegions).where(eq(storeTaxRegions.id, regionId));
  if (!row) throw new CheckoutError('NOT_FOUND');
  return row;
}

/**
 * Lists the store's tax regions in the order they were added (screen 43).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The regions with their status.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listStoreTaxRegions(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<TaxRegionRecord[]> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'view');
  const rows = await runInTenantContext(client, scope.context, (tx) =>
    tx.select().from(storeTaxRegions).orderBy(asc(storeTaxRegions.createdAt)),
  );
  return rows.map(describeTaxRegion);
}

/**
 * Adds a tax region, or saves one: one per country.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param regionId - The region, or `null` for a new one.
 * @param input - The country, tax name, rate and registration number.
 * @returns The saved region with its status.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` naming the field
 *   (`country` when the store already has a region there).
 * @see parseTaxRegionInput - the input's rules.
 */
export async function saveStoreTaxRegion(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  regionId: string | null,
  input: TaxRegionInput,
): Promise<TaxRegionRecord> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'edit');
  const region = parseTaxRegionInput(input);
  return runInTenantContext(client, scope.context, async (tx) => {
    if (regionId) await requireTaxRegionRow(tx, regionId);
    const [taken] = await tx
      .select({ id: storeTaxRegions.id })
      .from(storeTaxRegions)
      .where(
        and(
          eq(storeTaxRegions.country, region.country),
          regionId ? ne(storeTaxRegions.id, regionId) : undefined,
        ),
      );
    if (taken) throw new CheckoutError('VALIDATION', 'country');
    const [row] = regionId
      ? await tx
          .update(storeTaxRegions)
          .set({ ...region, updatedAt: new Date() })
          .where(eq(storeTaxRegions.id, regionId))
          .returning()
      : await tx
          .insert(storeTaxRegions)
          .values({ storeId, ...region })
          .returning();
    if (!row) throw new Error('The tax region was not saved.');
    return describeTaxRegion(row);
  });
}

/**
 * Deletes a tax region: the store stops collecting tax there.
 *
 * @param client - The database client.
 * @param userId - Who deletes it (needs settings: edit).
 * @param storeId - The store.
 * @param regionId - The region.
 * @returns The deleted region, for the audit log.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteStoreTaxRegion(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  regionId: string,
): Promise<TaxRegionRecord> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const row = await requireTaxRegionRow(tx, regionId);
    await tx.delete(storeTaxRegions).where(eq(storeTaxRegions.id, regionId));
    return describeTaxRegion(row);
  });
}

/**
 * Reads how the store's taxes are calculated.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The settings; the defaults until a save.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStoreTaxSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<TaxSettings> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'view');
  const [row] = await runInTenantContext(client, scope.context, (tx) =>
    tx.select().from(storeTaxSettings),
  );
  return row
    ? { pricesIncludeTax: row.pricesIncludeTax, chargeTaxOnShipping: row.chargeTaxOnShipping }
    : TAX_DEFAULTS;
}

/**
 * Saves how the store's taxes are calculated; what the save leaves out stays.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The settings after the save.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function saveStoreTaxSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: { readonly [Key in keyof TaxSettings]?: boolean | undefined },
): Promise<TaxSettings> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const [row] = await tx.select().from(storeTaxSettings);
    const values = {
      pricesIncludeTax:
        input.pricesIncludeTax ?? row?.pricesIncludeTax ?? TAX_DEFAULTS.pricesIncludeTax,
      chargeTaxOnShipping:
        input.chargeTaxOnShipping ?? row?.chargeTaxOnShipping ?? TAX_DEFAULTS.chargeTaxOnShipping,
      updatedAt: new Date(),
      updatedBy: userId,
    };
    await tx
      .insert(storeTaxSettings)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storeTaxSettings.storeId, set: values });
    return {
      pricesIncludeTax: values.pricesIncludeTax,
      chargeTaxOnShipping: values.chargeTaxOnShipping,
    };
  });
}

/**
 * Reads the store's tax regions and calculation for its own checkout (P4-05): no person, the
 * store's context.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns The regions with their status, and the settings (the defaults until a save).
 * @see selectTaxRegion - the region an order is charged in.
 */
export async function readShopperTaxes(
  client: DatabaseClient,
  storeId: string,
): Promise<{ readonly regions: readonly TaxRegionRecord[]; readonly settings: TaxSettings }> {
  return runInTenantContext(client, { storeId }, async (tx) => {
    const regions = await tx.select().from(storeTaxRegions).orderBy(asc(storeTaxRegions.createdAt));
    const [row] = await tx.select().from(storeTaxSettings);
    return {
      regions: regions.map(describeTaxRegion),
      settings: row
        ? { pricesIncludeTax: row.pricesIncludeTax, chargeTaxOnShipping: row.chargeTaxOnShipping }
        : TAX_DEFAULTS,
    };
  });
}
