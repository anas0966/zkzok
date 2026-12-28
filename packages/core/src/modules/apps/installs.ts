/**
 * Installing apps in a store (P5-02, screens 24, 25 and 108): the catalog with each app's
 * installation, installing with the access shown, removing, and approving a wider request.
 * Read with settings: view; changed with settings: edit, since an app reaches store data.
 * @module apps
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import {
  APP_CATALOG,
  findAppListing,
  listMissingAppAccess,
  type AppAccess,
  type AppListing,
} from './catalog.ts';
import { AppError } from './errors.ts';
import { storeApps } from './schema.ts';
import { isStoreVerified } from '../verification/index.ts';

/** An app installed in a store. */
export interface StoreAppInstallation {
  readonly appId: string;
  readonly planId: string;
  /** What the owner approved. */
  readonly grantedAccess: readonly AppAccess[];
  /** What the app asks for now beyond that, waiting for approval. */
  readonly missingAccess: readonly AppAccess[];
  readonly installedBy: string;
  readonly installedAt: Date;
  readonly accessApprovedAt: Date | null;
}

/** An app of the catalog, with its installation in the store if any. */
export interface StoreAppRecord {
  readonly listing: AppListing;
  readonly installation: StoreAppInstallation | null;
}

type StoreAppRow = typeof storeApps.$inferSelect;

/**
 * Checks the member's access to the store's apps.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's scope.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see resolveStoreAreaScope - the access check.
 */
export async function requireAppsAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new AppError(scope);
  return scope;
}

/**
 * Describes an installation, with what its app asks for beyond the approval.
 *
 * @param row - The installation.
 * @returns The record.
 */
function describeStoreAppInstallation(row: StoreAppRow): StoreAppInstallation {
  const listing = findAppListing(row.appId);
  return {
    appId: row.appId,
    planId: row.planId,
    grantedAccess: row.grantedAccess,
    missingAccess: listing ? listMissingAppAccess(listing.access, row.grantedAccess) : [],
    installedBy: row.installedBy,
    installedAt: row.installedAt,
    accessApprovedAt: row.accessApprovedAt,
  };
}

/**
 * Reads one installation in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @param appId - The app.
 * @returns The installation.
 * @throws AppError `NOT_FOUND` when the app is not installed.
 */
async function requireStoreAppRow(tx: TenantTransaction, appId: string): Promise<StoreAppRow> {
  const [row] = await tx.select().from(storeApps).where(eq(storeApps.appId, appId));
  if (!row) throw new AppError('NOT_FOUND');
  return row;
}

/**
 * Lists the catalog with each app's installation in the store (screens 24 and 108).
 *
 * @param client - The database client.
 * @param userId - Who reads (needs settings: view).
 * @param storeId - The store.
 * @returns Every app, in the catalog's order.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listStoreApps(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreAppRecord[]> {
  const scope = await requireAppsAccess(client, userId, storeId, 'view');
  const rows = await runInTenantContext(client, scope.context, (tx) => tx.select().from(storeApps));
  return APP_CATALOG.map((listing) => {
    const row = rows.find((item) => item.appId === listing.id);
    return { listing, installation: row ? describeStoreAppInstallation(row) : null };
  });
}

/**
 * Lists the apps installed in a store, in its own context (the checkout's read, P5-05):
 * those whose access the owner approved.
 *
 * @param tx - The store's transaction.
 * @param category - Only the apps of this category.
 * @returns The installed apps' ids, in the catalog's order.
 * @see listStoreApps - the merchant's read.
 */
export async function listApprovedStoreAppIds(
  tx: TenantTransaction,
  category: AppListing['category'],
): Promise<string[]> {
  const rows = await tx.select().from(storeApps);
  return APP_CATALOG.filter(
    (listing) =>
      listing.category === category &&
      rows.some(
        (row) =>
          row.appId === listing.id &&
          listMissingAppAccess(listing.access, row.grantedAccess).length === 0,
      ),
  ).map((listing) => listing.id);
}

/**
 * Installs an app in the store on one of its plans, approving what it asks for now
 * (screen 25's dialog).
 *
 * @param client - The database client.
 * @param userId - Who installs (needs settings: edit).
 * @param storeId - The store.
 * @param appId - The app.
 * @param planId - One of its plans.
 * @returns The installation.
 * @throws AppError `NOT_FOUND` (app), `VALIDATION` (plan), `ALREADY_INSTALLED`, `FORBIDDEN`,
 *   `ARCHIVED`, `VERIFICATION_REQUIRED` (a payments app before the business is verified).
 */
export async function addStoreApp(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  appId: string,
  planId: string,
): Promise<StoreAppInstallation> {
  const scope = await requireAppsAccess(client, userId, storeId, 'edit');
  const listing = findAppListing(appId);
  if (!listing) throw new AppError('NOT_FOUND');
  if (!listing.plans.some((plan) => plan.id === planId)) {
    throw new AppError('VALIDATION', 'planId');
  }
  const [row] = await runInTenantContext(client, scope.context, async (tx) => {
    // Taking payments needs a verified business (P5-03).
    if (listing.category === 'payments' && !(await isStoreVerified(tx))) {
      throw new AppError('VERIFICATION_REQUIRED');
    }
    return tx
      .insert(storeApps)
      .values({ storeId, appId, planId, grantedAccess: listing.access, installedBy: userId })
      .onConflictDoNothing()
      .returning();
  });
  if (!row) throw new AppError('ALREADY_INSTALLED');
  return describeStoreAppInstallation(row);
}

/**
 * Removes an app from the store: it keeps no access. Installing it again asks afresh.
 *
 * @param client - The database client.
 * @param userId - Who removes it (needs settings: edit).
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The removed installation, for the audit log.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function removeStoreApp(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  appId: string,
): Promise<StoreAppInstallation> {
  const scope = await requireAppsAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const row = await requireStoreAppRow(tx, appId);
    await tx.delete(storeApps).where(eq(storeApps.id, row.id));
    return describeStoreAppInstallation(row);
  });
}

/**
 * Approves what an installed app asks for now (screen 108's "Review permissions").
 *
 * @param client - The database client.
 * @param userId - Who approves (needs settings: edit).
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The installation, nothing missing.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function approveStoreAppAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  appId: string,
): Promise<StoreAppInstallation> {
  const scope = await requireAppsAccess(client, userId, storeId, 'edit');
  const listing = findAppListing(appId);
  if (!listing) throw new AppError('NOT_FOUND');
  return runInTenantContext(client, scope.context, async (tx) => {
    const row = await requireStoreAppRow(tx, appId);
    const [updated] = await tx
      .update(storeApps)
      .set({ grantedAccess: listing.access, accessApprovedAt: new Date() })
      .where(eq(storeApps.id, row.id))
      .returning();
    return describeStoreAppInstallation(updated ?? row);
  });
}
