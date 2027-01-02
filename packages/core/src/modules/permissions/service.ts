/**
 * Services of the permissions module (P1-05): each account's roles (templates seeded once,
 * custom ones added), role assignments per store, and the effective permissions of a person
 * in a store or across an account. Evaluated on every call, so a changed role applies to the
 * next request. Denial is the default: no assignment means no access.
 * @module permissions
 */
import {
  countAccountOwners,
  findAccountMember,
  listUserAccountIds,
  listUserAccounts,
  type AccountMember,
  type AccountSummary,
} from '../accounts/index.ts';
import { listUserProfiles } from '../identity/index.ts';
import { findUserStore, findUserStoreAccount, type Store } from '../stores/index.ts';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { hasRoomInPlan, readStorePlanLimits } from '../../plan-limits.ts';
import { ServiceError, isUniqueViolation, parseServiceInput } from '../../errors.ts';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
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
  hasAreaAccess,
  normalizePermissions,
  type PermissionArea,
  type PermissionAreas,
  type PermissionSet,
  type RequiredAccess,
  type RoleLimits,
  type RoleTemplate,
} from './catalog.ts';
import { roles, storeRoleAssignments } from './schema.ts';
import { maskEmailAddress, maskPhoneNumber } from '../notifications/rules.ts';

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
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'NAME_TAKEN'
  | 'ROLE_IN_USE'
  | 'GRANT_EXCEEDS_OWN'
  | 'PLAN_LIMIT';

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
  return parseServiceInput(ROLE_INPUT, input, (field) => new AccessError('VALIDATION', field));
}

/** English names of the templates (the admin shows translated ones). */
const TEMPLATE_NAMES: Readonly<Record<RoleTemplate, string>> = {
  admin: 'Admin',
  manager: 'Manager',
  accountant: 'Accountant',
  support: 'Support',
  fulfillment: 'Fulfillment',
};

/** Codes of a referencing row blocking a delete: foreign key (23503) or RESTRICT (23001). */
const REFERENCE_VIOLATION_CODES = new Set(['23503', '23001']);

/**
 * Tells whether a database error is a referencing row blocking the change.
 *
 * @param error - What the query threw (Drizzle wraps the driver error in `cause`).
 * @returns True for a foreign-key or RESTRICT violation.
 */
function isForeignKeyViolation(error: unknown): boolean {
  const record = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return [record?.code, record?.cause?.code].some(
    (code) => typeof code === 'string' && REFERENCE_VIOLATION_CODES.has(code),
  );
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

/** What access decisions need from a membership: the role and the two-factor hold. */
type MemberStanding = Pick<AccountMember, 'role' | 'twoFactorRequired'>;

/**
 * Reads the person's membership of an account: one query by default, or a list read once
 * per request (`createAccessEvaluator`, P2-01).
 */
type MemberLookup = (accountId: string) => Promise<MemberStanding | null>;

/**
 * Reads a person's membership, treating it as absent while their invitation's condition is
 * unmet: a member who must use two-factor (screen 10) and has not turned it on sees nothing
 * of the account. Owners are never held back (they set the rule).
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param readMember - How to read the membership (a per-request list; one query when
 *   omitted).
 * @returns Their membership, or `null` when absent or held back.
 * @see resolveAccountAccess - uses it.
 */
async function findActiveMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  readMember: MemberLookup = (id) => findAccountMember(client, userId, id),
): Promise<MemberStanding | null> {
  const member = await readMember(accountId);
  if (!member || member.role === 'owner' || !member.twoFactorRequired) return member;
  const [profile] = await listUserProfiles(client.db, [userId]);
  return profile?.twoFactorEnabled ? member : null;
}

/**
 * The person's effective permissions across an account: everything for an owner, otherwise
 * the most their store roles allow.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param readMember - How to read the membership (a per-request list; one query when
 *   omitted).
 * @returns Their access, or `null` when they are not a member.
 * @see resolveStoreAccess - in one store.
 */
export async function resolveAccountAccess(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  readMember?: MemberLookup,
): Promise<EffectiveAccess | null> {
  const member = await findActiveMember(client, userId, accountId, readMember);
  if (!member) return null;
  if (member.role === 'owner') {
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
 * @param readMember - How to read the membership (a per-request list; one query when
 *   omitted).
 * @returns Their access, or `null` when the store is not theirs to see.
 * @see resolveAccountAccess - across the account.
 */
export async function resolveStoreAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  readMember?: MemberLookup,
): Promise<EffectiveAccess | null> {
  const accountId = await findUserStoreAccount(client, userId, storeId);
  if (!accountId) return null;
  const member = await findActiveMember(client, userId, accountId, readMember);
  if (!member) return null;
  if (member.role === 'owner') {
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

/** A store the person may work in for one area: its tenant context, settings and access. */
export interface StoreAreaScope {
  /** For `runInTenantContext`: the person, the store's account and the store. */
  readonly context: {
    readonly userId: string;
    readonly accountId: string;
    readonly storeId: string;
  };
  readonly store: Store;
  readonly access: EffectiveAccess;
}

/** Why a store area was refused: not theirs (or no such store), no right, or archived. */
export type StoreAreaRefusal = 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED';

/**
 * Checks the person may work in one area of a store, the shared first step of every store
 * service (catalog, media…): the store is theirs, their role reaches the area, and a write
 * is not to an archived store. Each module turns a refusal into its own error.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store (anything not a UUID is "not found").
 * @param area - The area, e.g. `products`, or areas any of which is enough.
 * @param required - View to read; edit or export otherwise (refused in archived stores).
 * @returns The scope, or why it was refused.
 * @see resolveStoreAccess - the permissions it reads.
 * @see hasAreaAccess - the check.
 */
export async function resolveStoreAreaScope(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  area: PermissionAreas,
  required: RequiredAccess,
): Promise<StoreAreaScope | StoreAreaRefusal> {
  const access = z.uuid().safeParse(storeId).success
    ? await resolveStoreAccess(client, userId, storeId)
    : null;
  const store = access ? await findUserStore(client, userId, storeId) : null;
  if (!access || !store) return 'NOT_FOUND';
  if (!hasAreaAccess(access.permissions, area, required)) return 'FORBIDDEN';
  if (required !== 'view' && store.archivedAt) return 'ARCHIVED';
  return { context: { userId, accountId: access.accountId, storeId }, store, access };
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
 * @returns The role as it was (its name, for the audit log).
 * @throws AccessError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (a template), `ROLE_IN_USE`.
 */
export async function deleteRole(
  client: DatabaseClient,
  userId: string,
  roleId: string,
): Promise<Role> {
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
  }).catch((error: unknown) => {
    // A pending invitation still offers it (team_invitation_stores restricts the delete).
    if (isForeignKeyViolation(error)) throw new AccessError('ROLE_IN_USE');
    throw error;
  });
  return existing;
}

/** What `assignStoreRole` needs. */
export interface StoreRoleAssignment {
  readonly storeId: string;
  /** The member receiving the role (already in the account; invites in P1-06). */
  readonly memberUserId: string;
  readonly roleId: string;
}

/** A role the asker may hand out in a store, with the account both belong to. */
export interface GrantableRole {
  readonly accountId: string;
  readonly role: Role;
}

/**
 * Checks the person may hand out a role in a store: "settings: edit" there, the role is the
 * account's, and it grants nothing beyond their own access there.
 *
 * @param client - The database client.
 * @param userId - Who hands it out.
 * @param storeId - The store.
 * @param roleId - The role.
 * @returns The role and its account.
 * @throws AccessError `NOT_FOUND` (store, or `roleId`), `FORBIDDEN`, `GRANT_EXCEEDS_OWN`.
 * @see assignStoreRole - gives it.
 * @see inviteTeamMember - offers it in an invitation.
 */
export async function checkRoleGrantable(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  roleId: string,
): Promise<GrantableRole> {
  const access = await resolveStoreAccess(client, userId, storeId);
  if (!access) throw new AccessError('NOT_FOUND', 'storeId');
  if (!hasAccess(access.permissions.settings, 'edit')) throw new AccessError('FORBIDDEN');
  if (!z.uuid().safeParse(roleId).success) throw new AccessError('NOT_FOUND', 'roleId');
  const [role] = await runInTenantContext(client, { userId, accountId: access.accountId }, (tx) =>
    tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), eq(roles.accountId, access.accountId))),
  );
  if (!role) throw new AccessError('NOT_FOUND', 'roleId');
  assertGrantWithinOwn(access, role.permissions);
  return { accountId: access.accountId, role };
}

/** What `assignStoreRole` needs. */
export interface StoreRoleAssignment {
  readonly storeId: string;
  /** The member receiving the role (already in the account). */
  readonly memberUserId: string;
  readonly roleId: string;
}

/**
 * Gives a member a role in a store, replacing any role they held there.
 *
 * @param client - The database client.
 * @param userId - Who assigns it (needs settings: edit in that store, and every grant).
 * @param assignment - Store, member and role.
 * @returns Resolves once assigned.
 * @throws AccessError `NOT_FOUND` (store or role not in the account), `FORBIDDEN`, `GRANT_EXCEEDS_OWN`.
 * @see checkRoleGrantable - the checks.
 */
export async function assignStoreRole(
  client: DatabaseClient,
  userId: string,
  { storeId, memberUserId, roleId }: StoreRoleAssignment,
): Promise<void> {
  const { accountId } = await checkRoleGrantable(client, userId, storeId, roleId);
  await replaceMemberStoreRoles(client, {
    accountId,
    actorUserId: userId,
    memberUserId,
    storeIds: [storeId],
    assignments: [{ storeId, roleId }],
  });
}

/** One store and the role held there. */
export interface StoreRole {
  readonly storeId: string;
  readonly roleId: string;
}

/** What `replaceMemberStoreRoles` needs. */
export interface MemberStoreRoles {
  readonly accountId: string;
  /** Who makes the change (the member themself when accepting an invitation). */
  readonly actorUserId: string;
  readonly memberUserId: string;
  /** The stores being decided: roles there not listed in `assignments` are removed. */
  readonly storeIds: readonly string[];
  /** The roles to hold, each in one of `storeIds`. */
  readonly assignments: readonly StoreRole[];
}

/**
 * Sets a member's roles in some stores of an account: listed ones are given (replacing the
 * role held there), others among `storeIds` are taken away, stores outside are untouched.
 * The caller has checked the right to do so (`checkRoleGrantable` per store).
 *
 * @param client - The database client.
 * @param change - Account, actor, member, the stores decided and the roles to hold.
 * @returns Resolves once saved.
 * @throws AccessError `PLAN_LIMIT` (`storeId`) when a store's plan has no staff seat left.
 * @see checkRoleGrantable - the checks callers make first.
 */
export async function replaceMemberStoreRoles(
  client: DatabaseClient,
  { accountId, actorUserId, memberUserId, storeIds, assignments }: MemberStoreRoles,
): Promise<void> {
  if (storeIds.length === 0) return;
  const kept = new Set(assignments.map((assignment) => assignment.storeId));
  const dropped = storeIds.filter((storeId) => !kept.has(storeId));
  await runInTenantContext(client, { userId: actorUserId, accountId }, async (tx) => {
    if (dropped.length > 0) {
      await tx
        .delete(storeRoleAssignments)
        .where(
          and(
            eq(storeRoleAssignments.userId, memberUserId),
            inArray(storeRoleAssignments.storeId, dropped),
          ),
        );
    }
    const held = new Set(
      (
        await tx
          .select({ storeId: storeRoleAssignments.storeId })
          .from(storeRoleAssignments)
          .where(eq(storeRoleAssignments.userId, memberUserId))
      ).map((row) => row.storeId),
    );
    for (const { storeId, roleId } of assignments) {
      // A new person in a store takes one of its plan's staff seats (P5-12).
      if (!held.has(storeId)) {
        const limits = await readStorePlanLimits(tx, storeId);
        if (!hasRoomInPlan(limits.staffSeats, await countStoreStaff(tx, storeId))) {
          throw new AccessError('PLAN_LIMIT', 'storeId');
        }
      }
      await tx
        .insert(storeRoleAssignments)
        .values({ accountId, storeId, userId: memberUserId, roleId })
        .onConflictDoUpdate({
          target: [storeRoleAssignments.storeId, storeRoleAssignments.userId],
          set: { roleId },
        });
    }
  });
}

/**
 * Counts the people with a role in a store: its staff seats in use (the account's owner holds
 * none; P5-12).
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns How many hold a role there.
 */
export async function countStoreStaff(tx: TenantTransaction, storeId: string): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(storeRoleAssignments)
    .where(eq(storeRoleAssignments.storeId, storeId));
  return row?.total ?? 0;
}

/**
 * Takes away every store role a member holds in an account (removal from the team).
 *
 * @param client - The database client.
 * @param userId - Who removes them (checked by the caller).
 * @param accountId - The account.
 * @param memberUserId - The member.
 * @returns Resolves once removed.
 * @see removeTeamMember - the checks.
 */
export async function removeMemberStoreRoles(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
): Promise<void> {
  await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx.delete(storeRoleAssignments).where(eq(storeRoleAssignments.userId, memberUserId)),
  );
}

/** A member's role in a store, as the team list shows it. */
export interface AccountRoleAssignment {
  readonly storeId: string;
  readonly userId: string;
  readonly roleId: string;
}

/**
 * Lists every store role held in an account. The caller checks the asker may see the team.
 *
 * @param client - The database client.
 * @param userId - Who asks (a member).
 * @param accountId - The account.
 * @returns The assignments.
 * @see listTeamMembers - the team list.
 */
export async function listAccountRoleAssignments(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<AccountRoleAssignment[]> {
  return runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({
        storeId: storeRoleAssignments.storeId,
        userId: storeRoleAssignments.userId,
        roleId: storeRoleAssignments.roleId,
      })
      .from(storeRoleAssignments),
  );
}

/**
 * Reads some of an account's roles in the account's context (an invitation's preview and
 * email, before the reader is a member). The caller has proven the link to the account.
 *
 * @param client - The database client.
 * @param accountId - The account.
 * @param roleIds - The roles.
 * @returns The roles found.
 * @see listAccountRoles - for members, with counts.
 */
export async function listAccountRolesById(
  client: DatabaseClient,
  accountId: string,
  roleIds: readonly string[],
): Promise<Role[]> {
  if (roleIds.length === 0) return [];
  return runInTenantContext(client, { accountId }, (tx) =>
    tx
      .select()
      .from(roles)
      .where(and(eq(roles.accountId, accountId), inArray(roles.id, [...roleIds]))),
  );
}

/**
 * Finds an account's role made from a template, seeding the templates first if needed
 * (ownership transfer gives the previous owner the Admin role everywhere).
 *
 * @param client - The database client.
 * @param userId - Who asks (a member).
 * @param accountId - The account.
 * @param template - Which template.
 * @returns The role's id.
 * @throws Error when the template row is missing after seeding (should not happen).
 */
export async function findTemplateRoleId(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  template: RoleTemplate,
): Promise<string> {
  await ensureTemplateRoles(client, userId, accountId);
  const [role] = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.accountId, accountId), eq(roles.template, template))),
  );
  if (!role) throw new Error(`Template role "${template}" is missing.`);
  return role.id;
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
  /**
   * The person's accounts with their standing, read once per request and shared by every
   * access check (P2-01).
   *
   * @returns The accounts, oldest membership first.
   */
  accounts(): Promise<AccountSummary[]>;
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
 * @see listUserAccounts - the memberships, read once.
 */
export function createAccessEvaluator(client: DatabaseClient, userId: string): AccessEvaluator {
  const stores = new Map<string, Promise<EffectiveAccess | null>>();
  const accounts = new Map<string, Promise<EffectiveAccess | null>>();
  let memberships: Promise<AccountSummary[]> | undefined;
  const listMemberships = () => (memberships ??= listUserAccounts(client, userId));
  const readMember: MemberLookup = async (accountId) =>
    (await listMemberships()).find((account) => account.id === accountId) ?? null;
  return {
    accounts: listMemberships,
    store(storeId) {
      let found = stores.get(storeId);
      if (!found) {
        found = resolveStoreAccess(client, userId, storeId, readMember);
        stores.set(storeId, found);
      }
      return found;
    },
    account(accountId) {
      let found = accounts.get(accountId);
      if (!found) {
        found = resolveAccountAccess(client, userId, accountId, readMember);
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
  const member = await findActiveMember(client, userId, accountId);
  if (!member) return [];
  if (member.role === 'owner') return [...storeIds];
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

/** The stores of an account where a person reaches one area: all of them, or some. */
export interface StoreAreaReach {
  /** For `runInTenantContext`: the person and the account. */
  readonly context: { readonly userId: string; readonly accountId: string };
  /** The person owns the account, so every store is in reach. */
  readonly all: boolean;
  /** The stores in reach (when not `all`). */
  readonly storeIds: ReadonlySet<string>;
}

/**
 * Lists the stores of an account where a person reaches an area at a level: every store for
 * an owner, otherwise the stores whose role grants it. Account-wide screens (shared
 * warehouses, P2-07) show and change a store's data only within this reach.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account (anything not a UUID is "not found").
 * @param area - The area, e.g. `warehouses`.
 * @param required - View to read; edit to change.
 * @returns The reach, or `null` when they are not a member or reach no store.
 * @see resolveAccountAccess - the account's merged permissions.
 */
export async function resolveStoreAreaReach(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  area: PermissionArea,
  required: RequiredAccess,
): Promise<StoreAreaReach | null> {
  if (!z.uuid().safeParse(accountId).success) return null;
  const member = await findActiveMember(client, userId, accountId);
  if (!member) return null;
  const context = { userId, accountId };
  if (member.role === 'owner') return { context, all: true, storeIds: new Set() };
  const held = await runInTenantContext(client, context, (tx) =>
    tx
      .select({ storeId: storeRoleAssignments.storeId, permissions: roles.permissions })
      .from(storeRoleAssignments)
      .innerJoin(roles, eq(roles.id, storeRoleAssignments.roleId))
      .where(eq(storeRoleAssignments.userId, userId)),
  );
  const storeIds = new Set(
    held.filter((row) => hasAccess(row.permissions[area], required)).map((row) => row.storeId),
  );
  return storeIds.size === 0 ? null : { context, all: false, storeIds };
}

/** Contact a limit may mask: an email and a phone, either absent. */
interface LimitedContact {
  readonly email?: string | null;
  readonly phone?: string | null;
}

/**
 * Whether a member's role shows customers' contact masked ("hide customer contact", screen
 * 85); never for the owner.
 *
 * @param access - The member's access in the store.
 * @returns Whether to mask.
 */
export function isCustomerContactHidden(access: EffectiveAccess): boolean {
  return !access.isOwner && access.limits.hideCustomerContact;
}

/**
 * Masks a customer's phone and email: `+962•••••4567`, `r•••@example.com`; the rest stays
 * as it is.
 *
 * @param contact - What holds the contact (an order, a customer, an address…).
 * @returns The same, masked.
 * @see maskPhoneNumber - the phone's mask.
 * @see maskEmailAddress - the email's mask.
 */
export function maskCustomerContact<T extends LimitedContact>(contact: T): T {
  return {
    ...contact,
    ...(contact.email ? { email: maskEmailAddress(contact.email) } : {}),
    ...(contact.phone ? { phone: maskPhoneNumber(contact.phone) } : {}),
  };
}

/**
 * Masks a customer's contact for a role whose limits hide it (P4-11). The admin's reads call
 * it; the worker and the storefront read the contact whole through their own services.
 *
 * @param access - The member's access in the store.
 * @param contact - What holds the contact.
 * @returns The same, masked when the limit applies.
 * @see isCustomerContactHidden - when it applies.
 * @see maskCustomerContact - the mask.
 */
export function applyContactLimit<T extends LimitedContact>(
  access: EffectiveAccess,
  contact: T,
): T {
  return isCustomerContactHidden(access) ? maskCustomerContact(contact) : contact;
}
