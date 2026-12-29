// The online store's own permission area (docs/tasks/P3-10-permissions-audit.md): it is
// apart from settings in the services and in GraphQL, saved roles take their settings grant
// when it arrives, and deleting a menu, redirects or search synonyms (P5-11) and importing
// redirects are in the activity log.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import {
  listMenus,
  readThemeDraft,
  MenuError,
  ThemeError,
} from '../src/modules/online-store/index.ts';
import {
  assignStoreRole,
  createRole,
  roles,
  type PermissionArea,
} from '../src/modules/permissions/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const owner = createDatabaseClient(config.DATABASE_OWNER_URL, { applicationName: 'area-owner' });

afterAll(async () => {
  await closeDatabaseClient(owner);
});

/**
 * Adds a member to a store with a custom role holding only the given areas at edit.
 *
 * @param store - The store, its account and its owner.
 * @param store.owner - The account's owner.
 * @param store.accountId - The account.
 * @param store.storeId - The store.
 * @param areas - The areas the role may edit.
 * @returns The member.
 */
async function addMemberWithAreas(
  store: { readonly owner: string; readonly accountId: string; readonly storeId: string },
  areas: readonly PermissionArea[],
): Promise<string> {
  const member = randomUUID();
  await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
    tx
      .insert(accountMembers)
      .values({ accountId: store.accountId, userId: member, role: 'member' }),
  );
  const role = await createRole(client, store.owner, store.accountId, {
    name: `Only ${areas.join(' ')} ${randomUUID().slice(0, 6)}`,
    permissions: Object.fromEntries(areas.map((area) => [area, { level: 'edit', export: false }])),
    limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
  });
  await assignStoreRole(client, store.owner, {
    storeId: store.storeId,
    memberUserId: member,
    roleId: role.id,
  });
  return member;
}

/**
 * Runs a call and returns the code it is refused with.
 *
 * @param work - The call.
 * @returns The refusal's code, or `allowed`.
 */
async function readRefusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'allowed';
  } catch (error) {
    if (error instanceof ThemeError || error instanceof MenuError) return error.code;
    throw error;
  }
}

describe('the online store area', () => {
  it('is apart from settings in the services and in GraphQL', async () => {
    const store = await createCatalogStore();
    const settingsOnly = await addMemberWithAreas(store, ['settings']);
    const onlineStoreOnly = await addMemberWithAreas(store, ['onlineStore']);

    expect(await readRefusal(readThemeDraft(client, settingsOnly, store.storeId))).toBe(
      'FORBIDDEN',
    );
    expect(await readRefusal(listMenus(client, settingsOnly, store.storeId))).toBe('FORBIDDEN');
    expect(await readRefusal(readThemeDraft(client, onlineStoreOnly, store.storeId))).toBe(
      'allowed',
    );

    const query = `query ($storeId: ID!) { menus(storeId: $storeId) { id } }`;
    const refused = await runAs(settingsOnly, query, { storeId: store.storeId });
    expect(refused.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    expect(
      readData<{ menus: unknown[] }>(
        await runAs(onlineStoreOnly, query, { storeId: store.storeId }),
      ).menus,
    ).toEqual([]);
    // Domains stay with settings.
    const domains = `query ($storeId: ID!) { storeDomains(storeId: $storeId) { freeHost } }`;
    expect(
      (await runAs(onlineStoreOnly, domains, { storeId: store.storeId })).errors,
    ).toBeDefined();
    expect((await runAs(settingsOnly, domains, { storeId: store.storeId })).errors).toBeUndefined();
  });

  it('gives a role saved before it the grant the role has on settings', async () => {
    const { accountId } = await createCatalogStore();
    const grant = { level: 'view', export: true };
    const [saved] = await runInTenantContext(client, { accountId }, (tx) =>
      tx
        .insert(roles)
        .values({
          accountId,
          name: `Saved before P3-10 ${randomUUID().slice(0, 6)}`,
          // As stored before the area existed: no `onlineStore` key.
          permissions: sql`'{"settings": {"level": "view", "export": true}}'::jsonb`,
          limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
        } as never)
        .returning({ id: roles.id }),
    );
    // The migration, as the owner runs it.
    const migration = readFileSync(
      join(import.meta.dirname, '../../db/migrations/0044_online_store_permission_area.sql'),
      'utf8',
    );
    await owner.db.transaction(async (tx) => {
      for (const statement of migration.split('--> statement-breakpoint')) {
        await tx.execute(sql.raw(statement));
      }
    });
    const [after] = await runInTenantContext(client, { accountId }, (tx) =>
      tx
        .select({ permissions: roles.permissions })
        .from(roles)
        .where(eq(roles.id, saved?.id ?? '')),
    );
    expect(after?.permissions.onlineStore).toEqual(grant);
  });

  it('records deleting a menu, deleting redirects and importing redirects', async () => {
    const { owner: person, storeId, accountId } = await createCatalogStore();
    const menu = readData<{ createMenu: { id: string } }>(
      await runAs(
        person,
        `mutation ($storeId: ID!) { createMenu(storeId: $storeId, input: { title: { ar: "التذييل" }, placement: footer, items: [] }) { id } }`,
        { storeId },
      ),
    ).createMenu;
    readData(
      await runAs(
        person,
        `mutation ($storeId: ID!, $id: ID!) { deleteMenu(storeId: $storeId, id: $id) }`,
        {
          storeId,
          id: menu.id,
        },
      ),
    );
    const imported = readData<{ importRedirects: { created: number } }>(
      await runAs(
        person,
        `mutation ($storeId: ID!) { importRedirects(storeId: $storeId, rows: [{ from: "/old-a", to: "/" }, { from: "/old-b", to: "/" }]) { created } }`,
        { storeId },
      ),
    ).importRedirects;
    expect(imported.created).toBe(2);
    const listed = readData<{ redirects: { items: { id: string }[] } }>(
      await runAs(
        person,
        `query ($storeId: ID!) { redirects(storeId: $storeId) { items { id } } }`,
        {
          storeId,
        },
      ),
    ).redirects.items;
    readData(
      await runAs(
        person,
        `mutation ($storeId: ID!, $ids: [ID!]!) { deleteRedirects(storeId: $storeId, ids: $ids) }`,
        { storeId, ids: listed.map((item) => item.id) },
      ),
    );
    const group = readData<{ createSearchSynonyms: { id: string } }>(
      await runAs(
        person,
        `mutation ($storeId: ID!) { createSearchSynonyms(storeId: $storeId, words: ["جاكيت", "jacket"]) { id } }`,
        { storeId },
      ),
    ).createSearchSynonyms;
    readData(
      await runAs(
        person,
        `mutation ($storeId: ID!, $ids: [ID!]!) { deleteSearchSynonyms(storeId: $storeId, ids: $ids) }`,
        { storeId, ids: [group.id] },
      ),
    );
    // Deleting nothing records nothing.
    readData(
      await runAs(
        person,
        `mutation ($storeId: ID!) { deleteRedirects(storeId: $storeId, ids: ["${randomUUID()}"]) }`,
        { storeId },
      ),
    );
    const { events } = await listAuditEvents(client, person, accountId, {
      visibleStoreIds: null,
      limit: 10,
    });
    expect(
      events
        .filter((event) => event.category === 'onlineStore')
        .map((event) => [event.action, event.category, event.storeIds, event.details]),
    ).toEqual([
      [
        'onlineStore.synonymsDeleted',
        'onlineStore',
        [storeId],
        expect.objectContaining({ count: 1, names: ['جاكيت · jacket'] }),
      ],
      [
        'onlineStore.redirectsDeleted',
        'onlineStore',
        [storeId],
        expect.objectContaining({ count: 2 }),
      ],
      [
        'onlineStore.redirectsImported',
        'onlineStore',
        [storeId],
        expect.objectContaining({ created: 2, updated: 0, refused: 0 }),
      ],
      [
        'onlineStore.menusDeleted',
        'onlineStore',
        [storeId],
        expect.objectContaining({ name: 'التذييل' }),
      ],
    ]);
  });
});
