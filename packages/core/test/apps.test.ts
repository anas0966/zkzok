// The apps foundation against the real test database (docs/tasks/P5-02-apps-foundation.md):
// the platform's own apps in a code catalog; installing one for a store records the access
// the owner approved; a wider request waits for approval; settings editors only; each store
// sees its own installs.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  APP_CATALOG,
  APP_CATEGORIES,
  AppError,
  approveStoreAppAccess,
  findAppListing,
  addStoreApp,
  listMissingAppAccess,
  listStoreApps,
  storeApps,
  removeStoreApp,
} from '../src/modules/apps/index.ts';
import { ACCESS_LEVELS, PERMISSION_AREAS } from '../src/modules/permissions/catalog.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { storeVerifications } from '../src/modules/verification/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

/**
 * Marks a store's business verified, as the platform's review does (P5-03).
 *
 * @param storeId - The store.
 * @returns Resolves once saved.
 */
async function markStoreVerified(storeId: string): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx.insert(storeVerifications).values({ storeId, status: 'verified', verifiedAt: new Date() }),
  );
}

/**
 * Runs a call and returns the refusal's code.
 *
 * @param work - The call.
 * @returns The code.
 */
async function catchAppError(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error('expected an AppError');
}

describe('the app catalog', () => {
  it('lists the platform’s payment, shipping and messaging apps, each well formed', () => {
    expect(APP_CATALOG.map((app) => app.id)).toEqual([
      'stripe',
      'paypal',
      'tap',
      'aramex',
      'smsa',
      'dhl',
      'whatsapp',
    ]);
    expect(new Set(APP_CATALOG.map((app) => app.id)).size).toBe(APP_CATALOG.length);
    for (const app of APP_CATALOG) {
      expect(APP_CATEGORIES).toContain(app.category);
      expect(app.plans.length).toBeGreaterThan(0);
      for (const access of app.access) {
        expect(PERMISSION_AREAS).toContain(access.area);
        expect(ACCESS_LEVELS).toContain(access.level);
      }
    }
    expect(findAppListing('dhl')?.category).toBe('shipping');
    expect(findAppListing('whatsapp')?.category).toBe('messaging');
    expect(findAppListing('unknown')).toBeUndefined();
  });

  it('finds what an app asks for beyond what was approved', () => {
    const asked = [
      { area: 'orders', level: 'edit' },
      { area: 'customers', level: 'view' },
    ] as const;
    expect(listMissingAppAccess(asked, asked)).toEqual([]);
    // An edit grant covers a view request; a view grant does not cover edit.
    expect(
      listMissingAppAccess(
        [{ area: 'customers', level: 'view' }],
        [{ area: 'customers', level: 'edit' }],
      ),
    ).toEqual([]);
    expect(listMissingAppAccess(asked, [{ area: 'orders', level: 'view' }])).toEqual(asked);
  });
});

describe('store apps', () => {
  it('installs an app with the access shown, lists it, and removes it', async () => {
    const { owner, storeId } = await createCatalogStore();
    const before = await listStoreApps(client, owner, storeId);
    expect(before.map((app) => [app.listing.id, app.installation])).toEqual(
      APP_CATALOG.map((app) => [app.id, null]),
    );

    const installed = await addStoreApp(client, owner, storeId, 'dhl', 'free');
    expect(installed).toMatchObject({
      appId: 'dhl',
      planId: 'free',
      installedBy: owner,
      missingAccess: [],
    });
    expect(installed.grantedAccess).toEqual(findAppListing('dhl')?.access);
    const listed = await listStoreApps(client, owner, storeId);
    expect(listed.find((app) => app.listing.id === 'dhl')?.installation?.appId).toBe('dhl');

    expect(await catchAppError(addStoreApp(client, owner, storeId, 'dhl', 'free'))).toBe(
      'ALREADY_INSTALLED',
    );
    expect(await catchAppError(addStoreApp(client, owner, storeId, 'nope', 'free'))).toBe(
      'NOT_FOUND',
    );
    expect(await catchAppError(addStoreApp(client, owner, storeId, 'tap', 'gold'))).toBe(
      'VALIDATION',
    );

    expect((await removeStoreApp(client, owner, storeId, 'dhl')).appId).toBe('dhl');
    expect(
      (await listStoreApps(client, owner, storeId)).every((app) => app.installation === null),
    ).toBe(true);
    expect(await catchAppError(removeStoreApp(client, owner, storeId, 'dhl'))).toBe('NOT_FOUND');
  });

  it('takes payments apps only once the business is verified (P5-03)', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await catchAppError(addStoreApp(client, owner, storeId, 'stripe', 'free'))).toBe(
      'VERIFICATION_REQUIRED',
    );
    await markStoreVerified(storeId);
    expect((await addStoreApp(client, owner, storeId, 'stripe', 'free')).appId).toBe('stripe');
  });

  it('keeps a wider request waiting until the owner approves it', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    await markStoreVerified(storeId);
    await addStoreApp(client, owner, storeId, 'stripe', 'free');
    // As if Stripe's next version asked for more than was approved at install.
    await runInTenantContext(client, { storeId, accountId }, (tx) =>
      tx
        .update(storeApps)
        .set({ grantedAccess: [{ area: 'orders', level: 'view' }] })
        .where(eq(storeApps.appId, 'stripe')),
    );
    const waiting = (await listStoreApps(client, owner, storeId)).find(
      (app) => app.listing.id === 'stripe',
    );
    expect(waiting?.installation?.missingAccess.length).toBeGreaterThan(0);
    const approved = await approveStoreAppAccess(client, owner, storeId, 'stripe');
    expect(approved.missingAccess).toEqual([]);
    expect(approved.grantedAccess).toEqual(findAppListing('stripe')?.access);
    expect(approved.accessApprovedAt).not.toBeNull();
  });

  it('lets settings viewers read, editors install, and keeps each store’s apps apart', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    await addStoreApp(client, owner, storeId, 'aramex', 'free');
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect(
      (await listStoreApps(client, manager, storeId)).some((app) => app.installation !== null),
    ).toBe(true);
    expect(await catchAppError(addStoreApp(client, manager, storeId, 'smsa', 'free'))).toBe(
      'FORBIDDEN',
    );
    expect(await catchAppError(removeStoreApp(client, manager, storeId, 'aramex'))).toBe(
      'FORBIDDEN',
    );

    const other = await createCatalogStore();
    expect(await catchAppError(listStoreApps(client, other.owner, storeId))).toBe('NOT_FOUND');
    expect(
      (await listStoreApps(client, other.owner, other.storeId)).every(
        (app) => app.installation === null,
      ),
    ).toBe(true);
    // The same app installs in another store on its own.
    await addStoreApp(client, other.owner, other.storeId, 'aramex', 'free');

    await archiveStore(client, owner, storeId);
    expect(await catchAppError(addStoreApp(client, owner, storeId, 'smsa', 'free'))).toBe(
      'ARCHIVED',
    );
  });
});
