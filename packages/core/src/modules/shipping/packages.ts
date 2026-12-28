/**
 * The boxes a store ships in (P5-08, screen 42's "Package sizes"): their sizes and own weight
 * price live rates and buy labels. One is the default: the first box saved, or the one marked;
 * deleting it makes the next one the default. Read with settings: view, changed with edit.
 * @module shipping
 */
import { runInTenantContext, type TenantTransaction, type DatabaseClient } from '@zkzok/db';
import { asc, eq, ne } from 'drizzle-orm';
import { ShippingError } from './errors.ts';
import {
  MAX_SHIPPING_PACKAGES,
  parseShippingPackageInput,
  type ShippingPackageInput,
  type ShippingPackageRule,
} from './rules.ts';
import { shippingPackages } from './schema.ts';
import { requireShippingAccess } from './zones.ts';

/** A saved box. */
export interface ShippingPackageRecord extends ShippingPackageRule {
  readonly id: string;
}

/**
 * Reads the store's boxes, the default first, in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @returns The boxes.
 */
async function readShippingPackageRecords(tx: TenantTransaction): Promise<ShippingPackageRecord[]> {
  const rows = await tx
    .select()
    .from(shippingPackages)
    .orderBy(asc(shippingPackages.position), asc(shippingPackages.createdAt));
  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      lengthCm: row.lengthCm,
      widthCm: row.widthCm,
      heightCm: row.heightCm,
      weightGrams: row.weightGrams,
      isDefault: row.isDefault,
    }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/**
 * Reads the box live rates are priced with: the store's default, or `null` without boxes.
 *
 * @param tx - The store's transaction.
 * @returns The default box.
 * @see calculateLiveShippingRates - its use.
 */
export async function readDefaultShippingPackage(
  tx: TenantTransaction,
): Promise<ShippingPackageRecord | null> {
  return (await readShippingPackageRecords(tx)).find((box) => box.isDefault) ?? null;
}

/**
 * Lists the store's boxes, the default first (screen 42).
 *
 * @param client - The database client.
 * @param userId - Who asks (settings: view).
 * @param storeId - The store.
 * @returns The boxes.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listShippingPackages(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<ShippingPackageRecord[]> {
  const scope = await requireShippingAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => readShippingPackageRecords(tx));
}

/**
 * Saves a box: a new one without an id (at most 20), at the end. Marking it the default takes
 * the mark from the other; the first box is the default whatever is sent.
 *
 * @param client - The database client.
 * @param userId - Who saves (settings: edit).
 * @param storeId - The store.
 * @param packageId - The box, or `null` for a new one.
 * @param input - Its name, sides and weight.
 * @returns The saved box.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `LIMIT_REACHED`, `VALIDATION`.
 */
export async function saveShippingPackage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  packageId: string | null,
  input: ShippingPackageInput,
): Promise<ShippingPackageRecord> {
  const scope = await requireShippingAccess(client, userId, storeId, 'edit');
  const box = parseShippingPackageInput(input);
  return runInTenantContext(client, scope.context, async (tx) => {
    const others = await tx
      .select()
      .from(shippingPackages)
      .where(packageId ? ne(shippingPackages.id, packageId) : undefined);
    const current = packageId
      ? (await tx.select().from(shippingPackages).where(eq(shippingPackages.id, packageId)))[0]
      : null;
    if (packageId && !current) throw new ShippingError('NOT_FOUND');
    if (!packageId && others.length >= MAX_SHIPPING_PACKAGES) {
      throw new ShippingError('LIMIT_REACHED');
    }
    // The only box is the default, and the default stays one until another takes the mark.
    const isDefault = box.isDefault || others.length === 0 || current?.isDefault === true;
    if (isDefault) {
      await tx
        .update(shippingPackages)
        .set({ isDefault: false })
        .where(eq(shippingPackages.isDefault, true));
    }
    const values = { ...box, isDefault };
    const [row] = current
      ? await tx
          .update(shippingPackages)
          .set(values)
          .where(eq(shippingPackages.id, current.id))
          .returning()
      : await tx
          .insert(shippingPackages)
          .values({
            storeId,
            position: Math.max(-1, ...others.map((other) => other.position)) + 1,
            ...values,
          })
          .returning();
    if (!row) throw new Error('The box was not saved.');
    return { id: row.id, ...values };
  });
}

/**
 * Deletes a box; when it was the default, the next box becomes the default.
 *
 * @param client - The database client.
 * @param userId - Who deletes (settings: edit).
 * @param storeId - The store.
 * @param packageId - The box.
 * @returns The deleted box.
 * @throws ShippingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteShippingPackage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  packageId: string,
): Promise<ShippingPackageRecord> {
  const scope = await requireShippingAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const [deleted] = await tx
      .delete(shippingPackages)
      .where(eq(shippingPackages.id, packageId))
      .returning();
    if (!deleted) throw new ShippingError('NOT_FOUND');
    if (deleted.isDefault) {
      const [next] = await readShippingPackageRecords(tx);
      if (next) {
        await tx
          .update(shippingPackages)
          .set({ isDefault: true })
          .where(eq(shippingPackages.id, next.id));
      }
    }
    return {
      id: deleted.id,
      name: deleted.name,
      lengthCm: deleted.lengthCm,
      widthCm: deleted.widthCm,
      heightCm: deleted.heightCm,
      weightGrams: deleted.weightGrams,
      isDefault: deleted.isDefault,
    };
  });
}
