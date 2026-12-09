/**
 * Services of the permissions module (P1-05): each account's roles (templates seeded once,
 * custom ones added), role assignments per store, and the effective permissions of a person
 * in a store or across an account. Evaluated on every call, so a changed role applies to the
 * next request. Denial is the default: no assignment means no access.
 * @module permissions
 */
import {
  countAccountOwners,
  findAccountMemberRole,
  listUserAccountIds,
} from '../accounts/index.ts';
import { findUserStoreAccount } from '../stores/index.ts';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { ServiceError } from '../../errors.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ACCESS_LEVELS,
  NO_LIMITS,
  OWNER_PERMISSIONS,
  PERMISSION_AREAS,
  ROLE_TEMPLATE_KEYS,
  ROLE_TEMPLATES,
  mergePermissions,
  findGrantViolations,
  hasAccess,
  normalizePermissions,
  type PermissionSet,
  type RequiredAccess,
  type RoleLimits,
  type RoleTemplate,
} from './catalog.ts';
import { roles, storeRoleAssignments } from './schema.ts';

/** A role as the services return it. */
export type Role = typeof roles.$inferSelect;

/** A role with how many members hold it (screen 85 list). */
export interface RoleSummary extends Role {
  readonly memberCount: number;
}

/** What a person may do in a store or account. */
export interface EffectiveAccess {
  readonly accountId: string;
  readonly isOwner: boolean;
  readonly permissions: PermissionSet;
  readonly limits: RoleLimits;
}

/** Why a permissions request was refused. */
export type AccessErrorCode =
  'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'NAME_TAKEN' | 'ROLE_IN_USE' | 'GRANT_EXCEEDS_OWN';

/** A refused permissions request; GraphQL passes `code` and `field` to the admin. */
export class AccessError extends ServiceError<AccessErrorCode> {}

/** One area's grant as clients send it. */
const AREA_GRANT = z.object({ level: z.enum(ACCESS_LEVELS), export: z.boolean() });

/** A role's grants: every area optional (missing = none), unknown areas refused. */
const PERMISSIONS_INPUT = z
  .object(Object.fromEntries(PERMISSION_AREAS.map((area) => [area, AREA_GRANT.optional()])))
  .strict()
  .transform((input) =>
    normalizePermissions(
      Object.fromEntries(
        PERMISSION_AREAS.map((area) => [area, input[area] ?? { level: 'none', export: false }]),
      ) as PermissionSet,
    ),
  );

/** A role as created or updated. */
const ROLE_INPUT = z.object({
  name: z.string().trim().min(1).max(40),
  permissions: PERMISSIONS_INPUT,
  limits: z.object({
    hideCustomerContact: z.boolean(),
    refundApprovalThresholdUsd: z.number().positive().max(1_000_000).nullable(),
  }),
});
export type RoleInput = z.input<typeof ROLE_INPUT>;

/**
 * Validates role input, turning the first issue into a `VALIDATION` error naming its field.
 *
 * @param input - What the client sent.
 * @returns Name, normalised permissions and limits.
 * @throws AccessError `VALIDATION`.
 */
function parseRoleInput(input: unknown): z.output<typeof ROLE_INPUT> {
  const parsed = ROLE_INPUT.safeParse(input);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    throw new AccessError('VALIDATION', path.length > 0 ? path.join('.') : undefined);
  }
  return parsed.data;
}

/** English names of the templates (the admin shows translated ones). */
const TEMPLATE_NAMES: Readonly<Record<RoleTemplate, string>> = {
  admin: 'Admin',
  manager: 'Manager',
  accountant: 'Accountant',
  support: 'Support',
  fulfillment: 'Fulfillment',
};

/**
 * Tells whether a database error is a unique-key violation (PostgreSQL 23505).
 *
 * @param error - What the query threw (Drizzle wraps the driver error in `cause`).
 * @returns True for a duplicate key.
 */
function isUniqueViolation(error: unknown): boolean {
  const record = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return record?.code === '23505' || record?.cause?.code === '23505';
}

/**
 * Seeds an account's template roles the first time they are needed; later calls change
 * nothing (one row per template, kept by a unique key).
 *
 * @param client - The database client.
 * @param userId - Who triggers it (a member).
 * @param accountId - The account.
 * @returns Resolves once the templates exist.
 */
async function ensureTemplateRoles(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<void> {
  await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .insert(roles)
      .values(
        ROLE_TEMPLATE_KEYS.map((template) => ({
          accountId,
          template,
          name: TEMPLATE_NAMES[template],
          permissions: ROLE_TEMPLATES[template].permissions,
          limits: ROLE_TEMPLATES[template].limits,
        })),
      )
      .onConflictDoNothing(),
  );
}

/**
 * The person's effective permissions across an account: everything for an owner, otherwise
 * the most their store roles allow.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @returns Their access, or `null` when they are not a member.
 * @see resolveStoreAccess - in one store.
 */
export async function resolveAccountAccess(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<EffectiveAccess | null> {
  const memberRole = await findAccountMemberRole(client, userId, accountId);
  if (!memberRole) return null;
  if (memberRole === 'owner') {
    return { accountId, isOwner: true, permissions: OWNER_PERMISSIONS, limits: NO_LIMITS };
  }
  const held = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ permissions: roles.permissions })
      .from(storeRoleAssignments)
      .innerJoin(roles, eq(roles.id, storeRoleAssignments.roleId))
      .where(eq(storeRoleAssignments.userId, userId)),
  );
  return {
    accountId,
    isOwner: false,
    permissions: mergePermissions(held.map((row) => row.permissions)),
    limits: NO_LIMITS,
  };
}

/**
 * The person's effective permissions in one store: everything for an account owner,
 * otherwise their role there. No role there means no access, and the store reads as missing.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns Their access, or `null` when the store is not theirs to see.
 * @see resolveAccountAccess - across the account.
 */
export async function resolveStoreAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<EffectiveAccess | null> {
  const accountId = await findUserStoreAccount(client, userId, storeId);
  if (!accountId) return null;
  const memberRole = await findAccountMemberRole(client, userId, accountId);
  if (memberRole === 'owner') {
    return { accountId, isOwner: true, permissions: OWNER_PERMISSIONS, limits: NO_LIMITS };
  }
  const [held] = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ permissions: roles.permissions, limits: roles.limits })
      .from(storeRoleAssignments)
      .innerJoin(roles, eq(roles.id, storeRoleAssignments.roleId))
      .where(
        and(eq(storeRoleAssignments.storeId, storeId), eq(storeRoleAssignments.userId, userId)),
      ),
  );
  if (!held) return null;
  return { accountId, isOwner: false, permissions: held.permissions, limits: held.limits };
}

/**
 * Checks the person may manage roles in the account ("settings: edit" there).
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param required - What they need on settings (view to list, edit to change).
 * @returns Their access.
 * @throws AccessError `NOT_FOUND` when not a member, `FORBIDDEN` without the right.
 */
async function requireSettingsAccess(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  required: RequiredAccess,
): Promise<EffectiveAccess> {
  const access = await resolveAccountAccess(client, userId, accountId);
  if (!access) throw new AccessError('NOT_FOUND');
  if (!hasAccess(access.permissions.settings, required)) throw new AccessError('FORBIDDEN');
  return access;
}

/**
 * Refuses grants beyond the editor's own (an owner holds everything).
 *
 * @param access - The editor's access.
 * @param permissions - The grants being saved.
 * @returns Nothing.
 * @throws AccessError `GRANT_EXCEEDS_OWN` naming the areas.
 */
function assertGrantWithinOwn(access: EffectiveAccess, permissions: PermissionSet): void {
  const exceeding = findGrantViolations(access.permissions, permissions);
  if (exceeding.length > 0) throw new AccessError('GRANT_EXCEEDS_OWN', exceeding.join(','));
}

/**
 * Lists an account's roles (templates seeded on first use) with their member counts.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param accountId - The account.
 * @returns The roles (templates first, then custom by name) and the number of owners.
 * @throws AccessError `NOT_FOUND` or `FORBIDDEN`.
 */
export async function listAccountRoles(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<{ roles: RoleSummary[]; ownerCount: number }> {
  await requireSettingsAccess(client, userId, accountId, 'view');
  await ensureTemplateRoles(client, userId, accountId);
  const rows = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({
        role: roles,
        memberCount: sql<number>`count(distinct ${storeRoleAssignments.userId})::int`,
      })
      .from(roles)
      .leftJoin(storeRoleAssignments, eq(storeRoleAssignments.roleId, roles.id))
      .where(eq(roles.accountId, accountId))
      .groupBy(roles.id),
  );
  const findSortRank = (role: Role): number =>
    role.template ? ROLE_TEMPLATE_KEYS.indexOf(role.template) : ROLE_TEMPLATE_KEYS.length;
  const summaries = rows
    .map(({ role, memberCount }) => ({ ...role, memberCount }))
    .sort((a, b) => findSortRank(a) - findSortRank(b) || a.name.localeCompare(b.name));
  return { roles: summaries, ownerCount: await countAccountOwners(client, userId, accountId) };
}

/**
 * Finds which of the person's accounts holds a role, and the role.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param roleId - The role.
 * @returns The role, or `null` when it is not in any of their accounts.
 */
async function findUserRole(
  client: DatabaseClient,
  userId: string,
  roleId: string,
): Promise<Role | null> {
  if (!z.uuid().safeParse(roleId).success) return null;
  for (const accountId of await listUserAccountIds(client, userId)) {
    const [role] = await runInTenantContext(client, { userId, accountId }, (tx) =>
      tx.select().from(roles).where(eq(roles.id, roleId)),
    );
    if (role) return role;
  }
  return null;
}

/**
 * Creates a custom role (screen 85 "New role" and "Duplicate").
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs settings: edit, and every grant themself).
 * @param accountId - The account.
 * @param input - Name, grants and limits.
 * @returns The role.
 * @throws AccessError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, `NAME_TAKEN`, `GRANT_EXCEEDS_OWN`.
 */
export async function createRole(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  input: RoleInput,
): Promise<Role> {
  const role = parseRoleInput(input);
  const access = await requireSettingsAccess(client, userId, accountId, 'edit');
  assertGrantWithinOwn(access, role.permissions);
  try {
    const [created] = await runInTenantContext(client, { userId, accountId }, (tx) =>
      tx
        .insert(roles)
        .values({ accountId, template: null, ...role })
        .returning(),
    );
    if (!created) throw new Error('role insert returned nothing');
    return created;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AccessError('NAME_TAKEN', 'name');
    throw error;
  }
}

/**
 * Saves a role's name, grants and limits (screen 85 "Save role"); applies to the next
 * request of everyone holding it.
 *
 * @param client - The database client.
 * @param userId - Who edits it (needs settings: edit, and every grant themself).
 * @param roleId - The role.
 * @param input - Name, grants and limits.
 * @returns The role.
 * @throws AccessError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, `NAME_TAKEN`, `GRANT_EXCEEDS_OWN`.
 */
export async function updateRole(
  client: DatabaseClient,
  userId: string,
  roleId: string,
  input: RoleInput,
): Promise<Role> {
  const role = parseRoleInput(input);
  const existing = await findUserRole(client, userId, roleId);
  if (!existing) throw new AccessError('NOT_FOUND');
  const access = await requireSettingsAccess(client, userId, existing.accountId, 'edit');
  assertGrantWithinOwn(access, role.permissions);
  try {
    const [updated] = await runInTenantContext(
      client,
      { userId, accountId: existing.accountId },
      (tx) =>
        tx
          .update(roles)
          .set({ ...role, updatedAt: new Date() })
          .where(eq(roles.id, roleId))
          .returning(),
    );
    if (!updated) throw new AccessError('NOT_FOUND');
    return updated;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AccessError('NAME_TAKEN', 'name');
    throw error;
  }
}

/**
 * Deletes a custom role that nobody holds.
 *
 * @param client - The database client.
 * @param userId - Who deletes it (needs settings: edit).
 * @param roleId - The role.
 * @returns Resolves once deleted.
 * @throws AccessError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (a template), `ROLE_IN_USE`.
 */
export async function deleteRole(
  client: DatabaseClient,
  userId: string,
  roleId: string,
): Promise<void> {
  const existing = await findUserRole(client, userId, roleId);
  if (!existing) throw new AccessError('NOT_FOUND');
  await requireSettingsAccess(client, userId, existing.accountId, 'edit');
  if (existing.template) throw new AccessError('VALIDATION', 'template');
  await runInTenantContext(client, { userId, accountId: existing.accountId }, async (tx) => {
    const [assigned] = await tx
      .select({ id: storeRoleAssignments.id })
      .from(storeRoleAssignments)
      .where(eq(storeRoleAssignments.roleId, roleId))
      .limit(1);
    if (assigned) throw new AccessError('ROLE_IN_USE');
    await tx.delete(roles).where(eq(roles.id, roleId));
  });
}

/** What `assignStoreRole` needs. */
export interface StoreRoleAssignment {
  readonly storeId: string;
  /** The member receiving the role (already in the account; invites in P1-06). */
  readonly memberUserId: string;
  readonly roleId: string;
}

/**
 * Gives a member a role in a store, replacing any role they held there (team, P1-06).
 *
 * @param client - The database client.
 * @param userId - Who assigns it (needs settings: edit in that store, and every grant).
 * @param assignment - Store, member and role.
 * @returns Resolves once assigned.
 * @throws AccessError `NOT_FOUND` (store or role not in the account), `FORBIDDEN`, `GRANT_EXCEEDS_OWN`.
 */
export async function assignStoreRole(
  client: DatabaseClient,
  userId: string,
  { storeId, memberUserId, roleId }: StoreRoleAssignment,
): Promise<void> {
  const access = await resolveStoreAccess(client, userId, storeId);
  if (!access) throw new AccessError('NOT_FOUND');
  if (!hasAccess(access.permissions.settings, 'edit')) throw new AccessError('FORBIDDEN');
  const [role] = await runInTenantContext(client, { userId, accountId: access.accountId }, (tx) =>
    tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), eq(roles.accountId, access.accountId))),
  );
  if (!role) throw new AccessError('NOT_FOUND', 'roleId');
  assertGrantWithinOwn(access, role.permissions);
  await runInTenantContext(client, { userId, accountId: access.accountId }, (tx) =>
    tx
      .insert(storeRoleAssignments)
      .values({ accountId: access.accountId, storeId, userId: memberUserId, roleId })
      .onConflictDoUpdate({
        target: [storeRoleAssignments.storeId, storeRoleAssignments.userId],
        set: { roleId },
      }),
  );
}

/** Checks access for one request, reading each store and account once. */
export interface AccessEvaluator {
  /**
   * The person's access in a store, or `null` when it is not theirs to see.
   *
   * @param storeId - The store.
   * @returns Their access.
   */
  store(storeId: string): Promise<EffectiveAccess | null>;
  /**
   * The person's access across an account, or `null` when not a member.
   *
   * @param accountId - The account.
   * @returns Their access.
   */
  account(accountId: string): Promise<EffectiveAccess | null>;
}

/**
 * Creates the evaluator for one request (a new one per request, so role changes apply to
 * the next request, never mid-way through one).
 *
 * @param client - The database client.
 * @param userId - The signed-in person.
 * @returns The evaluator.
 * @see resolveStoreAccess - store access.
 * @see resolveAccountAccess - account access.
 */
export function createAccessEvaluator(client: DatabaseClient, userId: string): AccessEvaluator {
  const stores = new Map<string, Promise<EffectiveAccess | null>>();
  const accounts = new Map<string, Promise<EffectiveAccess | null>>();
  return {
    store(storeId) {
      let found = stores.get(storeId);
      if (!found) {
        found = resolveStoreAccess(client, userId, storeId);
        stores.set(storeId, found);
      }
      return found;
    },
    account(accountId) {
      let found = accounts.get(accountId);
      if (!found) {
        found = resolveAccountAccess(client, userId, accountId);
        accounts.set(accountId, found);
      }
      return found;
    },
  };
}

/**
 * Lists the stores a person can see in an account: all for an owner, otherwise those where
 * they hold a role.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param storeIds - Candidate stores in that account.
 * @returns The visible store ids.
 */
export async function filterVisibleStoreIds(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  storeIds: readonly string[],
): Promise<string[]> {
  if ((await findAccountMemberRole(client, userId, accountId)) === 'owner') return [...storeIds];
  if (storeIds.length === 0) return [];
  const rows = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ storeId: storeRoleAssignments.storeId })
      .from(storeRoleAssignments)
      .where(
        and(
          eq(storeRoleAssignments.userId, userId),
          inArray(storeRoleAssignments.storeId, [...storeIds]),
        ),
      ),
  );
  return rows.map((row) => row.storeId);
}
