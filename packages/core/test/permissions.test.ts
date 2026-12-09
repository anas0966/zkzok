// Permissions: the catalog's rules, and roles, assignments and evaluation against the real
// test database (docs/tasks/P1-05-permissions.md).
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { assertTenantIsolation, findUnprotectedTables } from '@zkzok/db/testing';
import { count, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import {
  AccessError,
  OWNER_PERMISSIONS,
  PERMISSION_AREAS,
  ROLE_TEMPLATES,
  assignStoreRole,
  mergePermissions,
  createRole,
  deleteRole,
  filterVisibleStoreIds,
  findGrantViolations,
  hasAccess,
  listAccountRoles,
  normalizePermissions,
  resolveAccountAccess,
  resolveStoreAccess,
  roles,
  storeRoleAssignments,
  updateRole,
  type PermissionSet,
  type RoleInput,
} from '../src/modules/permissions/index.ts';
import { createStore } from '../src/modules/stores/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'permissions-test' });

afterAll(async () => {
  await closeDatabaseClient(client);
});

// A permission set with only the given grants (others none).
function grant(
  grants: Partial<Record<(typeof PERMISSION_AREAS)[number], [string, boolean]>>,
): PermissionSet {
  return Object.fromEntries(
    PERMISSION_AREAS.map((area) => {
      const [level, canExport] = grants[area] ?? ['none', false];
      return [area, { level, export: canExport }];
    }),
  ) as PermissionSet;
}

// An owner with one store; returns ids.
async function createOwnerWithStore(): Promise<{
  owner: string;
  accountId: string;
  storeId: string;
}> {
  const owner = randomUUID();
  const store = await createStore(client, owner, {
    name: 'Perm Store',
    subdomain: `perm-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });
  return { owner, accountId: store.accountId, storeId: store.id };
}

// Adds a non-owner member to an account (invites arrive in P1-06).
async function addMember(accountId: string): Promise<string> {
  const member = randomUUID();
  await runInTenantContext(client, { accountId }, (tx) =>
    tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
  );
  return member;
}

// The error a permissions call throws.
async function catchAccessError(work: Promise<unknown>): Promise<AccessError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AccessError) return error;
    throw error;
  }
  throw new Error('expected an AccessError');
}

const NO_LIMITS = { hideCustomerContact: false, refundApprovalThresholdUsd: null };

describe('catalog rules', () => {
  it('compares levels, and export needs at least view', () => {
    expect(hasAccess({ level: 'edit', export: false }, 'view')).toBe(true);
    expect(hasAccess({ level: 'view', export: false }, 'edit')).toBe(false);
    expect(hasAccess({ level: 'view', export: true }, 'export')).toBe(true);
    expect(hasAccess({ level: 'none', export: true }, 'export')).toBe(false);
    expect(hasAccess(undefined, 'view')).toBe(false);
  });

  it('drops export without view, and combines roles to their highest reach', () => {
    expect(normalizePermissions(grant({ orders: ['none', true] })).orders).toEqual({
      level: 'none',
      export: false,
    });
    const combined = mergePermissions([
      grant({ orders: ['view', true] }),
      grant({ orders: ['edit', false], refunds: ['view', false] }),
    ]);
    expect(combined.orders).toEqual({ level: 'edit', export: true });
    expect(combined.refunds).toEqual({ level: 'view', export: false });
    expect(mergePermissions([]).orders.level).toBe('none');
  });

  it('finds grants beyond the editor’s own', () => {
    const editor = grant({ orders: ['edit', false], customers: ['view', true] });
    expect(
      findGrantViolations(editor, grant({ orders: ['view', false], customers: ['view', true] })),
    ).toEqual([]);
    expect(
      findGrantViolations(editor, grant({ orders: ['edit', true], payouts: ['view', false] })),
    ).toEqual(['orders', 'payouts']);
  });

  it('defines every area in every template, and admin equals the owner', () => {
    for (const template of Object.values(ROLE_TEMPLATES)) {
      expect(Object.keys(template.permissions).sort()).toEqual([...PERMISSION_AREAS].sort());
    }
    expect(ROLE_TEMPLATES.admin.permissions).toEqual(OWNER_PERMISSIONS);
    expect(ROLE_TEMPLATES.accountant.limits.hideCustomerContact).toBe(true);
  });
});

describe('roles in an account (screen 85)', () => {
  it('seeds the five templates once and counts the owner', async () => {
    const { owner, accountId } = await createOwnerWithStore();
    const first = await listAccountRoles(client, owner, accountId);
    const second = await listAccountRoles(client, owner, accountId);
    expect(first.roles.map((role) => role.template)).toEqual([
      'admin',
      'manager',
      'accountant',
      'support',
      'fulfillment',
    ]);
    expect(second.roles).toHaveLength(5);
    expect(first.ownerCount).toBe(1);
  });

  it('creates, renames and deletes a custom role, with unique names', async () => {
    const { owner, accountId } = await createOwnerWithStore();
    const input: RoleInput = {
      name: 'Marketing',
      permissions: {
        marketing: { level: 'edit', export: true },
        orders: { level: 'none', export: true },
      },
      limits: NO_LIMITS,
    };
    const role = await createRole(client, owner, accountId, input);
    expect(role.template).toBeNull();
    expect(role.permissions.orders).toEqual({ level: 'none', export: false });
    expect(role.permissions.products).toEqual({ level: 'none', export: false });

    const duplicate = await catchAccessError(
      createRole(client, owner, accountId, { ...input, name: ' marketing ' }),
    );
    expect(duplicate.code).toBe('NAME_TAKEN');
    const unknownArea = await catchAccessError(
      createRole(client, owner, accountId, {
        ...input,
        name: 'X',
        permissions: { weapons: { level: 'edit', export: false } },
      } as never),
    );
    expect(unknownArea.code).toBe('VALIDATION');

    const renamed = await updateRole(client, owner, role.id, { ...input, name: 'Growth' });
    expect(renamed.name).toBe('Growth');
    await deleteRole(client, owner, role.id);
    expect(
      (await listAccountRoles(client, owner, accountId)).roles.some((item) => item.id === role.id),
    ).toBe(false);
  });

  it('keeps templates, and roles still held, from being deleted', async () => {
    const { owner, accountId, storeId } = await createOwnerWithStore();
    const { roles: listed } = await listAccountRoles(client, owner, accountId);
    const accountant = listed.find((role) => role.template === 'accountant');
    expect((await catchAccessError(deleteRole(client, owner, accountant?.id ?? ''))).code).toBe(
      'VALIDATION',
    );

    const custom = await createRole(client, owner, accountId, {
      name: 'Packers',
      permissions: { orders: { level: 'view', export: false } },
      limits: NO_LIMITS,
    });
    await assignStoreRole(client, owner, {
      storeId,
      memberUserId: await addMember(accountId),
      roleId: custom.id,
    });
    expect((await catchAccessError(deleteRole(client, owner, custom.id))).code).toBe('ROLE_IN_USE');
    expect(
      (await listAccountRoles(client, owner, accountId)).roles.find((role) => role.id === custom.id)
        ?.memberCount,
    ).toBe(1);
  });
});

describe('effective permissions', () => {
  it('gives the owner everything and a member only their role, applied on the next call', async () => {
    const { owner, accountId, storeId } = await createOwnerWithStore();
    expect((await resolveStoreAccess(client, owner, storeId))?.permissions).toEqual(
      OWNER_PERMISSIONS,
    );

    const member = await addMember(accountId);
    expect(await resolveStoreAccess(client, member, storeId)).toBeNull();

    const { roles: listed } = await listAccountRoles(client, owner, accountId);
    const accountant = listed.find((role) => role.template === 'accountant');
    if (!accountant) throw new Error('no accountant template');
    await assignStoreRole(client, owner, { storeId, memberUserId: member, roleId: accountant.id });
    const access = await resolveStoreAccess(client, member, storeId);
    expect(access?.isOwner).toBe(false);
    expect(access?.permissions.payouts).toEqual({ level: 'edit', export: true });
    expect(access?.limits.hideCustomerContact).toBe(true);

    await updateRole(client, owner, accountant.id, {
      name: accountant.name,
      permissions: { payouts: { level: 'view', export: false } },
      limits: NO_LIMITS,
    });
    expect((await resolveStoreAccess(client, member, storeId))?.permissions.payouts).toEqual({
      level: 'view',
      export: false,
    });
  });

  it('lets a member see only the stores they hold a role in', async () => {
    const { owner, accountId, storeId } = await createOwnerWithStore();
    const second = await createStore(client, owner, {
      name: 'Second',
      subdomain: `perm-${randomUUID().slice(0, 8)}`,
      industry: 'home',
      country: 'AE',
      sellingStage: 'online',
    });
    const member = await addMember(accountId);
    const role = await createRole(client, owner, accountId, {
      name: 'Viewer',
      permissions: { orders: { level: 'view', export: false } },
      limits: NO_LIMITS,
    });
    await assignStoreRole(client, owner, {
      storeId: second.id,
      memberUserId: member,
      roleId: role.id,
    });
    expect(await filterVisibleStoreIds(client, member, accountId, [storeId, second.id])).toEqual([
      second.id,
    ]);
    expect(await filterVisibleStoreIds(client, owner, accountId, [storeId, second.id])).toEqual([
      storeId,
      second.id,
    ]);
    expect(await resolveStoreAccess(client, member, storeId)).toBeNull();
  });

  it('never lets a member grant what they do not hold', async () => {
    const { owner, accountId, storeId } = await createOwnerWithStore();
    const member = await addMember(accountId);
    const ops = await createRole(client, owner, accountId, {
      name: 'Ops lead',
      permissions: {
        settings: { level: 'edit', export: false },
        orders: { level: 'edit', export: false },
      },
      limits: NO_LIMITS,
    });
    await assignStoreRole(client, owner, { storeId, memberUserId: member, roleId: ops.id });

    const tooMuch = await catchAccessError(
      createRole(client, member, accountId, {
        name: 'Finance',
        permissions: {
          payouts: { level: 'view', export: false },
          orders: { level: 'edit', export: true },
        },
        limits: NO_LIMITS,
      }),
    );
    expect(tooMuch).toMatchObject({ code: 'GRANT_EXCEEDS_OWN', field: 'orders,payouts' });
    const allowed = await createRole(client, member, accountId, {
      name: 'Order viewer',
      permissions: { orders: { level: 'view', export: false } },
      limits: NO_LIMITS,
    });
    expect(allowed.name).toBe('Order viewer');

    const { roles: listed } = await listAccountRoles(client, member, accountId);
    const admin = listed.find((role) => role.template === 'admin');
    const escalate = await catchAccessError(
      assignStoreRole(client, member, { storeId, memberUserId: member, roleId: admin?.id ?? '' }),
    );
    expect(escalate.code).toBe('GRANT_EXCEEDS_OWN');
  });

  it('refuses role management without settings access, and hides other accounts', async () => {
    const { owner, accountId, storeId } = await createOwnerWithStore();
    const member = await addMember(accountId);
    expect((await catchAccessError(listAccountRoles(client, member, accountId))).code).toBe(
      'FORBIDDEN',
    );
    expect(
      (await resolveAccountAccess(client, member, accountId))?.permissions.settings.level,
    ).toBe('none');

    const stranger = randomUUID();
    expect((await catchAccessError(listAccountRoles(client, stranger, accountId))).code).toBe(
      'NOT_FOUND',
    );
    const { roles: listed } = await listAccountRoles(client, owner, accountId);
    const anyRole = listed[0];
    expect(
      (
        await catchAccessError(
          updateRole(client, stranger, anyRole?.id ?? '', {
            name: 'x',
            permissions: {},
            limits: NO_LIMITS,
          }),
        )
      ).code,
    ).toBe('NOT_FOUND');
    expect(await resolveStoreAccess(client, stranger, storeId)).toBeNull();
  });
});

describe('isolation of the permissions tables', () => {
  it('keeps roles and assignments inside their account', async () => {
    const a = await createOwnerWithStore();
    const b = await createOwnerWithStore();
    await listAccountRoles(client, a.owner, a.accountId);
    await listAccountRoles(client, b.owner, b.accountId);
    await assertTenantIsolation(
      client,
      { a: { accountId: a.accountId }, b: { accountId: b.accountId } },
      {
        insertRow: async (tx, tenant) => {
          await tx.insert(roles).values({
            accountId: tenant.accountId ?? '',
            name: `R ${randomUUID()}`,
            template: null,
            permissions: OWNER_PERMISSIONS,
            limits: NO_LIMITS,
          });
        },
        countRows: async (tx) =>
          (await tx.select({ n: count() }).from(roles).where(eq(roles.accountId, a.accountId)))[0]
            ?.n ?? 0,
        updateRows: async (tx) =>
          (
            await tx
              .update(roles)
              .set({ name: 'hijacked' })
              .where(eq(roles.accountId, a.accountId))
              .returning()
          ).length,
        deleteRows: async (tx) =>
          (await tx.delete(roles).where(eq(roles.accountId, a.accountId)).returning()).length,
      },
    );
    const forged = await runInTenantContext(client, { accountId: b.accountId }, (tx) =>
      tx
        .select({ n: count() })
        .from(storeRoleAssignments)
        .where(eq(storeRoleAssignments.accountId, a.accountId)),
    );
    expect(forged[0]?.n).toBe(0);
    expect(await findUnprotectedTables(client)).toEqual([]);
  });
});
