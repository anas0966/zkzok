/**
 * Services of the team module (P1-06): inviting people with a role per store (screens 10
 * and 171), accepting (55), the member list (09), changing or removing a member, and
 * transferring ownership (09b). Membership is kept by accounts and roles by permissions;
 * this module only orchestrates them through their services.
 * @module team
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  runInTenantContext,
  runInTransaction,
  type DatabaseClient,
  type TenantTransaction,
} from '@zkzok/db';
import { and, asc, count, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { ServiceError, parseServiceInput } from '../../errors.ts';
import {
  addAccountMember,
  findAccountMember,
  findAccountName,
  listAccountMembers,
  listUserAccountIds,
  removeAccountMember,
  setAccountMemberRole,
} from '../accounts/index.ts';
import { findUserIdByEmail, listUserProfiles, type SignedInUser } from '../identity/index.ts';
import type { Mailer } from '../mail/index.ts';
import {
  PERMISSION_AREAS,
  checkRoleGrantable,
  countStoreStaff,
  filterVisibleStoreIds,
  findTemplateRoleId,
  hasAccess,
  listAccountRoleAssignments,
  listAccountRolesById,
  mergePermissions,
  removeMemberStoreRoles,
  replaceMemberStoreRoles,
  resolveAccountAccess,
  resolveStoreAccess,
  type EffectiveAccess,
  type PermissionArea,
  type PermissionSet,
  type RequiredAccess,
  type Role,
  type RoleTemplate,
  type StoreRole,
} from '../permissions/index.ts';
import { listAccountStoreNames } from '../stores/index.ts';
import { hasRoomInPlan, readStorePlanLimits } from '../../plan-limits.ts';
import { renderTeamEmail } from './emails.ts';
import { teamInvitationStores, teamInvitations } from './schema.ts';

/** How long an invitation may stay open (screen 10 "Expires in"). */
export const INVITATION_EXPIRY_DAYS = [1, 3, 7, 14] as const;

/** The default of `INVITATION_EXPIRY_DAYS`. */
export const DEFAULT_INVITATION_EXPIRY_DAYS = 7;

/** One day in milliseconds. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a team request was refused. */
export type TeamErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ALREADY_MEMBER'
  | 'INVITATION_INVALID'
  | 'EMAIL_MISMATCH'
  | 'OWNER_LOCKED'
  | 'SELF'
  | 'TWO_FACTOR_REQUIRED'
  | 'CONFIRMATION_MISMATCH'
  | 'EMAIL_FAILED'
  | 'PLAN_LIMIT';

/** A refused team request; GraphQL passes `code` and `field` to the admin. */
export class TeamError extends ServiceError<TeamErrorCode> {}

/** Where invitation links point and how they are sent. */
export interface TeamMailContext {
  readonly mailer: Mailer;
  /** Public origin of the admin, e.g. `https://admin.zkzok.com`. */
  readonly appUrl: string;
}

/** A store and the role offered or held there, as the admin sends it. */
const STORE_ROLES_INPUT = z
  .array(z.object({ storeId: z.uuid(), roleId: z.uuid() }))
  .max(200)
  .refine(
    (stores) => new Set(stores.map((store) => store.storeId)).size === stores.length,
    'Each store appears once.',
  );

/** An invitation as the admin sends it (screen 10). */
const INVITE_INPUT = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.trim().toLowerCase()),
  name: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((name) => (name === '' ? null : (name ?? null))),
  stores: STORE_ROLES_INPUT.refine((stores) => stores.length > 0, 'Choose a store.'),
  twoFactorRequired: z.boolean(),
  expiresInDays: z
    .number()
    .int()
    .refine((days) => (INVITATION_EXPIRY_DAYS as readonly number[]).includes(days)),
});

/** What `inviteTeamMember` takes. */
export type InviteInput = z.input<typeof INVITE_INPUT>;

/**
 * Validates input, turning the first issue into a `VALIDATION` error naming its field.
 *
 * @param schema - The expected shape.
 * @param input - What the client sent.
 * @returns The parsed value.
 * @throws TeamError `VALIDATION`.
 */
function parseTeamInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  return parseServiceInput(
    schema,
    input,
    (field) => new TeamError('VALIDATION', field?.split('.')[0] ?? 'input'),
  );
}

/**
 * Hashes an invitation token for storage and lookup (the token itself is never stored).
 *
 * @param token - The token from the link.
 * @returns SHA-256 as hex.
 */
function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Creates a fresh invitation token: 32 random bytes, URL-safe.
 *
 * @returns The token (for the link) and its hash (for the row).
 */
function createInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInvitationToken(token) };
}

/**
 * Checks the person may see (view) or manage (edit) the account's team: "settings" across
 * the account.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param required - View to list, edit to change.
 * @returns Their access.
 * @throws TeamError `NOT_FOUND` when not a member, `FORBIDDEN` without the right.
 */
async function requireTeamAccess(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  required: RequiredAccess,
): Promise<EffectiveAccess> {
  const access = z.uuid().safeParse(accountId).success
    ? await resolveAccountAccess(client, userId, accountId)
    : null;
  if (!access) throw new TeamError('NOT_FOUND');
  if (!hasAccess(access.permissions.settings, required)) throw new TeamError('FORBIDDEN');
  return access;
}

/**
 * Checks every store and role may be handed out by the person, in the given account.
 *
 * @param client - The database client.
 * @param userId - Who hands them out.
 * @param accountId - The account they must all belong to.
 * @param stores - Stores and roles.
 * @returns The roles, in the order of `stores`.
 * @throws AccessError from `checkRoleGrantable`; TeamError `NOT_FOUND` (`storeId`) for a store
 *   of another account.
 */
async function checkStoreRolesGrantable(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  stores: readonly StoreRole[],
): Promise<Role[]> {
  const found: Role[] = [];
  for (const { storeId, roleId } of stores) {
    const grantable = await checkRoleGrantable(client, userId, storeId, roleId);
    if (grantable.accountId !== accountId) throw new TeamError('NOT_FOUND', 'storeId');
    found.push(grantable.role);
  }
  return found;
}

/**
 * Lists the areas none of the roles reaches (the email's "Not included" line).
 *
 * @param permissions - The roles' grants.
 * @returns The areas left out.
 */
function listExcludedAreas(permissions: readonly PermissionSet[]): PermissionArea[] {
  const merged = mergePermissions(permissions);
  return PERMISSION_AREAS.filter((area) => merged[area].level === 'none');
}

/** An invitation as the admin lists it (screen 09, "Pending invites"). */
export interface TeamInvitation {
  readonly id: string;
  readonly accountId: string;
  readonly email: string;
  readonly name: string | null;
  readonly invitedByUserId: string;
  readonly twoFactorRequired: boolean;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly stores: readonly StoreRole[];
}

/** What sending an invitation needs about it. */
interface InvitationMessage {
  readonly accountId: string;
  readonly email: string;
  readonly inviter: SignedInUser;
  readonly token: string;
  readonly stores: readonly StoreRole[];
  readonly roles: readonly Role[];
  readonly twoFactorRequired: boolean;
  readonly expiresInDays: number;
}

/**
 * Sends the invitation email (screen 171) in the inviter's language.
 *
 * @param client - The database client.
 * @param mail - Mailer and admin origin.
 * @param message - The invitation and its token.
 * @returns Resolves once the SMTP server took it.
 * @throws TeamError `EMAIL_FAILED` when it could not be sent (the invitation stays; resend it).
 */
async function sendInvitationEmail(
  client: DatabaseClient,
  mail: TeamMailContext,
  message: InvitationMessage,
): Promise<void> {
  const storeNames = new Map(
    (await listAccountStoreNames(client, message.accountId)).map((store) => [store.id, store.name]),
  );
  const rolesById = new Map(message.roles.map((role) => [role.id, role]));
  const rendered = renderTeamEmail(
    {
      accountName: (await findAccountName(client, message.accountId)) ?? '',
      inviterName: message.inviter.name,
      inviterEmail: message.inviter.email,
      stores: message.stores.map(({ storeId, roleId }) => ({
        storeName: storeNames.get(storeId) ?? '',
        roleName: rolesById.get(roleId)?.name ?? '',
        roleTemplate: rolesById.get(roleId)?.template ?? null,
      })),
      excludedAreas: listExcludedAreas(message.roles.map((role) => role.permissions)),
      twoFactorRequired: message.twoFactorRequired,
      url: `${mail.appUrl}/invite/${encodeURIComponent(message.token)}`,
      expiresInDays: message.expiresInDays,
    },
    message.inviter.locale,
  );
  try {
    await mail.mailer.sendMail({ to: message.email, ...rendered });
  } catch {
    throw new TeamError('EMAIL_FAILED');
  }
}

/**
 * Reads an invitation's stores and roles, within its account.
 *
 * @param client - The database client.
 * @param context - The tenant settings that make the rows readable.
 * @param invitationIds - The invitations.
 * @returns Stores and roles per invitation id.
 */
async function listInvitationStores(
  client: DatabaseClient,
  context: { userId?: string; accountId?: string; secretHash?: string },
  invitationIds: readonly string[],
): Promise<Map<string, StoreRole[]>> {
  const grouped = new Map<string, StoreRole[]>();
  if (invitationIds.length === 0) return grouped;
  const rows = await runInTenantContext(client, context, (tx) =>
    tx
      .select({
        invitationId: teamInvitationStores.invitationId,
        storeId: teamInvitationStores.storeId,
        roleId: teamInvitationStores.roleId,
      })
      .from(teamInvitationStores)
      .where(inArray(teamInvitationStores.invitationId, [...invitationIds])),
  );
  for (const { invitationId, storeId, roleId } of rows) {
    grouped.set(invitationId, [...(grouped.get(invitationId) ?? []), { storeId, roleId }]);
  }
  return grouped;
}

/**
 * Counts the invitations still open for a store: each will take a staff seat when accepted.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @param now - The current time (an expired invitation counts no more).
 * @returns How many.
 */
async function countPendingStoreInvitations(
  tx: TenantTransaction,
  storeId: string,
  now: Date,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(teamInvitationStores)
    .innerJoin(teamInvitations, eq(teamInvitations.id, teamInvitationStores.invitationId))
    .where(
      and(
        eq(teamInvitationStores.storeId, storeId),
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt),
        gt(teamInvitations.expiresAt, now),
      ),
    );
  return row?.total ?? 0;
}

/**
 * Invites someone to the account with a role in each chosen store, replacing any pending
 * invitation to the same address, and emails them the link.
 *
 * @param client - The database client.
 * @param mail - Mailer and admin origin.
 * @param inviter - The signed-in person inviting (settings: edit in every chosen store).
 * @param accountId - The account.
 * @param input - Address, name, stores and roles, two-factor condition, expiry.
 * @returns The invitation.
 * @throws TeamError `VALIDATION`, `NOT_FOUND`, `ALREADY_MEMBER`, `EMAIL_FAILED`; AccessError
 *   `FORBIDDEN` or `GRANT_EXCEEDS_OWN`.
 * @see acceptInvitation - the other end.
 */
export async function inviteTeamMember(
  client: DatabaseClient,
  mail: TeamMailContext,
  inviter: SignedInUser,
  accountId: string,
  input: InviteInput,
): Promise<TeamInvitation> {
  const parsed = parseTeamInput(INVITE_INPUT, input);
  await requireTeamAccess(client, inviter.userId, accountId, 'edit');
  const roles = await checkStoreRolesGrantable(client, inviter.userId, accountId, parsed.stores);
  const existingUserId = await findUserIdByEmail(client.db, parsed.email);
  if (existingUserId && (await findAccountMember(client, existingUserId, accountId))) {
    throw new TeamError('ALREADY_MEMBER', 'email');
  }
  const { token, tokenHash } = createInvitationToken();
  const invitation = await runInTenantContext(
    client,
    { userId: inviter.userId, accountId },
    async (tx) => {
      const now = new Date();
      await tx
        .update(teamInvitations)
        .set({ revokedAt: now })
        .where(
          and(
            eq(teamInvitations.accountId, accountId),
            eq(teamInvitations.email, parsed.email),
            isNull(teamInvitations.acceptedAt),
            isNull(teamInvitations.revokedAt),
          ),
        );
      const [row] = await tx
        .insert(teamInvitations)
        .values({
          accountId,
          email: parsed.email,
          name: parsed.name,
          invitedByUserId: inviter.userId,
          tokenHash,
          twoFactorRequired: parsed.twoFactorRequired,
          locale: inviter.locale,
          expiresAt: new Date(now.getTime() + parsed.expiresInDays * DAY_MS),
        })
        .returning();
      if (!row) throw new Error('The invitation was not saved.');
      // Each store's plan must have a staff seat for the person invited (P5-12).
      for (const store of parsed.stores) {
        const limits = await readStorePlanLimits(tx, store.storeId);
        const used =
          (await countStoreStaff(tx, store.storeId)) +
          (await countPendingStoreInvitations(tx, store.storeId, now));
        if (!hasRoomInPlan(limits.staffSeats, used)) throw new TeamError('PLAN_LIMIT', 'stores');
      }
      await tx
        .insert(teamInvitationStores)
        .values(parsed.stores.map((store) => ({ invitationId: row.id, accountId, ...store })));
      return row;
    },
  );
  await sendInvitationEmail(client, mail, {
    accountId,
    email: parsed.email,
    inviter,
    token,
    stores: parsed.stores,
    roles,
    twoFactorRequired: parsed.twoFactorRequired,
    expiresInDays: parsed.expiresInDays,
  });
  return {
    id: invitation.id,
    accountId: invitation.accountId,
    email: invitation.email,
    name: invitation.name,
    invitedByUserId: invitation.invitedByUserId,
    twoFactorRequired: invitation.twoFactorRequired,
    createdAt: invitation.createdAt,
    expiresAt: invitation.expiresAt,
    stores: parsed.stores,
  };
}

/**
 * Lists an account's invitations still waiting for an answer (expired ones included, so
 * they can be resent).
 *
 * @param client - The database client.
 * @param userId - Who asks (settings: view).
 * @param accountId - The account.
 * @returns The invitations, newest first.
 * @throws TeamError `NOT_FOUND` or `FORBIDDEN`.
 */
export async function listPendingInvitations(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<TeamInvitation[]> {
  await requireTeamAccess(client, userId, accountId, 'view');
  const rows = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select()
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.accountId, accountId),
          isNull(teamInvitations.acceptedAt),
          isNull(teamInvitations.revokedAt),
        ),
      )
      .orderBy(asc(teamInvitations.createdAt)),
  );
  const stores = await listInvitationStores(
    client,
    { userId, accountId },
    rows.map((row) => row.id),
  );
  return rows.reverse().map((row) => ({
    id: row.id,
    accountId: row.accountId,
    email: row.email,
    name: row.name,
    invitedByUserId: row.invitedByUserId,
    twoFactorRequired: row.twoFactorRequired,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    stores: stores.get(row.id) ?? [],
  }));
}

/** A pending invitation found among the person's accounts. */
type InvitationRow = typeof teamInvitations.$inferSelect;

/**
 * Finds a pending invitation in one of the person's accounts.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param invitationId - The invitation.
 * @returns The invitation, or `null` when it is not pending in any of their accounts.
 */
async function findPendingInvitation(
  client: DatabaseClient,
  userId: string,
  invitationId: string,
): Promise<InvitationRow | null> {
  if (!z.uuid().safeParse(invitationId).success) return null;
  for (const accountId of await listUserAccountIds(client, userId)) {
    const [row] = await runInTenantContext(client, { userId, accountId }, (tx) =>
      tx
        .select()
        .from(teamInvitations)
        .where(
          and(
            eq(teamInvitations.id, invitationId),
            isNull(teamInvitations.acceptedAt),
            isNull(teamInvitations.revokedAt),
          ),
        ),
    );
    if (row) return row;
  }
  return null;
}

/**
 * Sends an invitation again with a new link and a fresh expiry (the same length as before);
 * the old link stops working.
 *
 * @param client - The database client.
 * @param mail - Mailer and admin origin.
 * @param inviter - Who resends it (settings: edit, and may still grant every role in it).
 * @param invitationId - The invitation.
 * @returns The invitation.
 * @throws TeamError `NOT_FOUND`, `FORBIDDEN`, `EMAIL_FAILED`; AccessError `GRANT_EXCEEDS_OWN`.
 */
export async function resendInvitation(
  client: DatabaseClient,
  mail: TeamMailContext,
  inviter: SignedInUser,
  invitationId: string,
): Promise<TeamInvitation> {
  const existing = await findPendingInvitation(client, inviter.userId, invitationId);
  if (!existing) throw new TeamError('NOT_FOUND');
  const { accountId } = existing;
  await requireTeamAccess(client, inviter.userId, accountId, 'edit');
  const stores =
    (await listInvitationStores(client, { userId: inviter.userId, accountId }, [existing.id])).get(
      existing.id,
    ) ?? [];
  const roles = await checkStoreRolesGrantable(client, inviter.userId, accountId, stores);
  const expiresInDays = Math.max(
    1,
    Math.round((existing.expiresAt.getTime() - existing.createdAt.getTime()) / DAY_MS),
  );
  const { token, tokenHash } = createInvitationToken();
  const now = new Date();
  const [row] = await runInTenantContext(client, { userId: inviter.userId, accountId }, (tx) =>
    tx
      .update(teamInvitations)
      .set({
        tokenHash,
        createdAt: now,
        expiresAt: new Date(now.getTime() + expiresInDays * DAY_MS),
        invitedByUserId: inviter.userId,
        locale: inviter.locale,
      })
      .where(eq(teamInvitations.id, existing.id))
      .returning(),
  );
  if (!row) throw new TeamError('NOT_FOUND');
  await sendInvitationEmail(client, mail, {
    accountId,
    email: row.email,
    inviter,
    token,
    stores,
    roles,
    twoFactorRequired: row.twoFactorRequired,
    expiresInDays,
  });
  return {
    id: row.id,
    accountId: row.accountId,
    email: row.email,
    name: row.name,
    invitedByUserId: row.invitedByUserId,
    twoFactorRequired: row.twoFactorRequired,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    stores,
  };
}

/**
 * Cancels a pending invitation; its link stops working.
 *
 * @param client - The database client.
 * @param userId - Who cancels it (settings: edit).
 * @param invitationId - The invitation.
 * @returns The invitation as it was (for the audit log).
 * @throws TeamError `NOT_FOUND` or `FORBIDDEN`.
 */
export async function revokeInvitation(
  client: DatabaseClient,
  userId: string,
  invitationId: string,
): Promise<TeamInvitation> {
  const existing = await findPendingInvitation(client, userId, invitationId);
  if (!existing) throw new TeamError('NOT_FOUND');
  await requireTeamAccess(client, userId, existing.accountId, 'edit');
  await runInTenantContext(client, { userId, accountId: existing.accountId }, (tx) =>
    tx
      .update(teamInvitations)
      .set({ revokedAt: new Date() })
      .where(eq(teamInvitations.id, existing.id)),
  );
  const stores =
    (
      await listInvitationStores(client, { userId, accountId: existing.accountId }, [existing.id])
    ).get(existing.id) ?? [];
  return {
    id: existing.id,
    accountId: existing.accountId,
    email: existing.email,
    name: existing.name,
    invitedByUserId: existing.invitedByUserId,
    twoFactorRequired: existing.twoFactorRequired,
    createdAt: existing.createdAt,
    expiresAt: existing.expiresAt,
    stores,
  };
}

/**
 * Finds a usable invitation by its link's token: pending, not expired. Readable before any
 * membership thanks to the secret-hash policy.
 *
 * @param client - The database client.
 * @param token - The token from the link.
 * @returns The invitation, or `null` (unknown, used, revoked or expired alike).
 */
async function findUsableInvitation(
  client: DatabaseClient,
  token: string,
): Promise<InvitationRow | null> {
  if (token.length === 0 || token.length > 200) return null;
  const secretHash = hashInvitationToken(token);
  const [row] = await runInTenantContext(client, { secretHash }, (tx) =>
    tx.select().from(teamInvitations).where(eq(teamInvitations.tokenHash, secretHash)),
  );
  if (!row || row.acceptedAt || row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
    return null;
  }
  return row;
}

/**
 * Resolves an invitation link to the address it was sent to (identity's
 * `/invitation/sign-up` uses it to create the account with that address only).
 *
 * @param client - The database client.
 * @param token - The token from the link.
 * @returns The address, or `null` when the link is no longer usable.
 * @see createInvitationSignUpPlugin - the caller.
 */
export async function readInvitedEmail(
  client: DatabaseClient,
  token: string,
): Promise<string | null> {
  return (await findUsableInvitation(client, token))?.email ?? null;
}

/** A store an invitation offers, as screen 55 shows it. */
export interface InvitationPreviewStore {
  readonly storeId: string;
  readonly storeName: string;
  readonly roleName: string;
  readonly roleTemplate: RoleTemplate | null;
  readonly permissions: PermissionSet;
}

/** What screen 55 shows before the person accepts. */
export interface InvitationPreview {
  readonly accountName: string;
  readonly inviterName: string;
  readonly email: string;
  readonly name: string | null;
  readonly twoFactorRequired: boolean;
  readonly expiresAt: Date;
  /** Whether the address already has an account (sign in) or not (choose a password). */
  readonly hasAccount: boolean;
  readonly stores: readonly InvitationPreviewStore[];
}

/** A store and role with what they are called (stores or roles since deleted read as missing). */
export interface ResolvedStoreRole extends StoreRole {
  readonly storeName: string | undefined;
  readonly role: Role | undefined;
}

/**
 * Looks up the names behind store and role ids of an account, in the account's context (an
 * invitation's preview, the audit log).
 *
 * @param client - The database client.
 * @param accountId - The account.
 * @param stores - Store and role ids.
 * @returns Each pair with its store name and role.
 * @see describeInvitation - screen 55.
 */
export async function resolveStoreRoles(
  client: DatabaseClient,
  accountId: string,
  stores: readonly StoreRole[],
): Promise<ResolvedStoreRole[]> {
  const storeNames = new Map(
    (await listAccountStoreNames(client, accountId)).map((store) => [store.id, store.name]),
  );
  const roles = new Map(
    (
      await listAccountRolesById(
        client,
        accountId,
        stores.map((store) => store.roleId),
      )
    ).map((role) => [role.id, role]),
  );
  return stores.map((store) => ({
    ...store,
    storeName: storeNames.get(store.storeId),
    role: roles.get(store.roleId),
  }));
}

/**
 * Describes an invitation to whoever holds its link (screen 55), without signing in.
 *
 * @param client - The database client.
 * @param token - The token from the link.
 * @returns The account, inviter, address and the stores with their roles.
 * @throws TeamError `INVITATION_INVALID` for any unusable link, whatever the reason.
 * @see acceptInvitation - next step.
 */
export async function describeInvitation(
  client: DatabaseClient,
  token: string,
): Promise<InvitationPreview> {
  const invitation = await findUsableInvitation(client, token);
  if (!invitation) throw new TeamError('INVITATION_INVALID');
  const { accountId } = invitation;
  const stores =
    (await listInvitationStores(client, { secretHash: invitation.tokenHash }, [invitation.id])).get(
      invitation.id,
    ) ?? [];
  const resolved = await resolveStoreRoles(client, accountId, stores);
  const [inviter] = await listUserProfiles(client.db, [invitation.invitedByUserId]);
  return {
    accountName: (await findAccountName(client, accountId)) ?? '',
    inviterName: inviter?.name ?? '',
    email: invitation.email,
    name: invitation.name,
    twoFactorRequired: invitation.twoFactorRequired,
    expiresAt: invitation.expiresAt,
    hasAccount: (await findUserIdByEmail(client.db, invitation.email)) !== null,
    stores: resolved.flatMap(({ storeId, storeName, role }) =>
      role && storeName !== undefined
        ? [
            {
              storeId,
              storeName,
              roleName: role.name,
              roleTemplate: role.template,
              permissions: role.permissions,
            },
          ]
        : [],
    ),
  };
}

/** What accepting gives the person. */
export interface AcceptedInvitation {
  readonly accountId: string;
  readonly storeIds: readonly string[];
  /** True when they must turn two-factor on before seeing the stores. */
  readonly twoFactorSetupRequired: boolean;
}

/**
 * Accepts an invitation as the signed-in person: joins the account and takes the offered
 * role in each store, in one transaction. The inviter's right to offer each role is checked
 * again, so an invitation never outlives the inviter's access.
 *
 * @param client - The database client.
 * @param viewer - The signed-in person; their address must be the invited one.
 * @param token - The token from the link.
 * @returns The account and stores joined.
 * @throws TeamError `INVITATION_INVALID`, `EMAIL_MISMATCH`, `ALREADY_MEMBER` (an owner).
 * @see describeInvitation - what they saw first.
 */
export async function acceptInvitation(
  client: DatabaseClient,
  viewer: SignedInUser,
  token: string,
): Promise<AcceptedInvitation> {
  const invitation = await findUsableInvitation(client, token);
  if (!invitation) throw new TeamError('INVITATION_INVALID');
  if (viewer.email.trim().toLowerCase() !== invitation.email) {
    throw new TeamError('EMAIL_MISMATCH');
  }
  const { accountId } = invitation;
  const member = await findAccountMember(client, viewer.userId, accountId);
  if (member?.role === 'owner') throw new TeamError('ALREADY_MEMBER');
  const stores =
    (await listInvitationStores(client, { secretHash: invitation.tokenHash }, [invitation.id])).get(
      invitation.id,
    ) ?? [];
  try {
    await checkStoreRolesGrantable(client, invitation.invitedByUserId, accountId, stores);
  } catch (error) {
    if (error instanceof ServiceError) throw new TeamError('INVITATION_INVALID');
    throw error;
  }
  await runInTransaction(client, async (transaction) => {
    const [accepted] = await runInTenantContext(
      transaction,
      { userId: viewer.userId, accountId },
      (tx) =>
        tx
          .update(teamInvitations)
          .set({ acceptedAt: new Date() })
          .where(
            and(
              eq(teamInvitations.id, invitation.id),
              isNull(teamInvitations.acceptedAt),
              isNull(teamInvitations.revokedAt),
            ),
          )
          .returning({ id: teamInvitations.id }),
    );
    // Someone accepted or cancelled it in between.
    if (!accepted) throw new TeamError('INVITATION_INVALID');
    await addAccountMember(transaction, {
      accountId,
      userId: viewer.userId,
      role: 'member',
      twoFactorRequired: invitation.twoFactorRequired,
    });
    await replaceMemberStoreRoles(transaction, {
      accountId,
      actorUserId: viewer.userId,
      memberUserId: viewer.userId,
      storeIds: stores.map((store) => store.storeId),
      assignments: stores,
    });
  });
  const [profile] = await listUserProfiles(client.db, [viewer.userId]);
  const twoFactorRequired = invitation.twoFactorRequired || (member?.twoFactorRequired ?? false);
  return {
    accountId,
    storeIds: stores.map((store) => store.storeId),
    twoFactorSetupRequired: twoFactorRequired && !profile?.twoFactorEnabled,
  };
}

/** A store and the role a member holds there, as the team list shows it. */
export interface TeamMemberStore {
  readonly storeId: string;
  readonly storeName: string;
  readonly roleId: string;
  readonly roleName: string;
  readonly roleTemplate: RoleTemplate | null;
}

/** A member as the team list shows them (screen 09). */
export interface TeamMember {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly isOwner: boolean;
  readonly twoFactorEnabled: boolean;
  /** Their invitation asked for two-factor; until it is on they see no store. */
  readonly twoFactorRequired: boolean;
  readonly lastActiveAt: Date | null;
  readonly joinedAt: Date;
  /** Only the stores the asker can see. */
  readonly stores: readonly TeamMemberStore[];
}

/**
 * Lists the account's team (screen 09): owners first, then members by when they joined,
 * with their roles in the stores the asker can see. Members with no such store are left out.
 *
 * @param client - The database client.
 * @param userId - Who asks (settings: view).
 * @param accountId - The account.
 * @returns The members.
 * @throws TeamError `NOT_FOUND` or `FORBIDDEN`.
 */
export async function listTeamMembers(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<TeamMember[]> {
  await requireTeamAccess(client, userId, accountId, 'view');
  const members = await listAccountMembers(client, userId, accountId);
  const assignments = await listAccountRoleAssignments(client, userId, accountId);
  const allStores = await listAccountStoreNames(client, accountId);
  const visible = new Set(
    await filterVisibleStoreIds(
      client,
      userId,
      accountId,
      allStores.map((store) => store.id),
    ),
  );
  const storeNames = new Map(allStores.map((store) => [store.id, store.name]));
  const roles = new Map(
    (
      await listAccountRolesById(client, accountId, [
        ...new Set(assignments.map((assignment) => assignment.roleId)),
      ])
    ).map((role) => [role.id, role]),
  );
  const profiles = new Map(
    (
      await listUserProfiles(
        client.db,
        members.map((member) => member.userId),
      )
    ).map((profile) => [profile.userId, profile]),
  );
  const team = members.flatMap((member): TeamMember[] => {
    const profile = profiles.get(member.userId);
    if (!profile) return [];
    const stores = assignments
      .filter(
        (assignment) => assignment.userId === member.userId && visible.has(assignment.storeId),
      )
      .flatMap((assignment) => {
        const role = roles.get(assignment.roleId);
        return role
          ? [
              {
                storeId: assignment.storeId,
                storeName: storeNames.get(assignment.storeId) ?? '',
                roleId: role.id,
                roleName: role.name,
                roleTemplate: role.template,
              },
            ]
          : [];
      });
    const isOwner = member.role === 'owner';
    if (!isOwner && stores.length === 0 && member.userId !== userId) return [];
    return [
      {
        userId: member.userId,
        name: profile.name,
        email: profile.email,
        isOwner,
        twoFactorEnabled: profile.twoFactorEnabled,
        twoFactorRequired: member.twoFactorRequired,
        lastActiveAt: profile.lastActiveAt,
        joinedAt: member.createdAt,
        stores,
      },
    ];
  });
  return team.sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
}

/**
 * Lists the account's stores where the person may change the team ("settings: edit").
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @returns Store ids.
 */
async function listManagedStoreIds(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<string[]> {
  const managed: string[] = [];
  for (const store of await listAccountStoreNames(client, accountId)) {
    const access = await resolveStoreAccess(client, userId, store.id);
    if (access && hasAccess(access.permissions.settings, 'edit')) managed.push(store.id);
  }
  return managed;
}

/**
 * Finds a member the person may change: not themself and not an owner.
 *
 * @param client - The database client.
 * @param userId - Who changes them.
 * @param accountId - The account.
 * @param memberUserId - The member.
 * @returns Resolves when allowed.
 * @throws TeamError `NOT_FOUND`, `SELF`, `OWNER_LOCKED`.
 */
async function requireEditableMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
): Promise<void> {
  if (memberUserId === userId) throw new TeamError('SELF');
  const member = z.uuid().safeParse(memberUserId).success
    ? await findAccountMember(client, memberUserId, accountId)
    : null;
  if (!member) throw new TeamError('NOT_FOUND');
  if (member.role === 'owner') throw new TeamError('OWNER_LOCKED');
}

/**
 * Changes a member's roles in the stores the person manages (screen 09 "Edit access"):
 * listed stores get the role given, other managed stores lose theirs, unmanaged stores stay.
 *
 * @param client - The database client.
 * @param userId - Who changes them (settings: edit in the stores touched, every grant).
 * @param accountId - The account.
 * @param memberUserId - The member.
 * @param stores - The roles to hold.
 * @returns Resolves once saved; applies to the member's next request.
 * @throws TeamError `VALIDATION`, `NOT_FOUND`, `FORBIDDEN`, `SELF`, `OWNER_LOCKED`; AccessError.
 */
export async function updateTeamMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
  stores: readonly StoreRole[],
): Promise<void> {
  const parsed = parseTeamInput(STORE_ROLES_INPUT, stores);
  await requireTeamAccess(client, userId, accountId, 'edit');
  await requireEditableMember(client, userId, accountId, memberUserId);
  await checkStoreRolesGrantable(client, userId, accountId, parsed);
  await replaceMemberStoreRoles(client, {
    accountId,
    actorUserId: userId,
    memberUserId,
    storeIds: await listManagedStoreIds(client, userId, accountId),
    assignments: parsed,
  });
}

/**
 * Removes a member from the account: their store roles and membership go at once, so their
 * next request sees nothing of it.
 *
 * @param client - The database client.
 * @param userId - Who removes them (settings: edit in every store the member holds a role in).
 * @param accountId - The account.
 * @param memberUserId - The member.
 * @returns Resolves once removed.
 * @throws TeamError `NOT_FOUND`, `FORBIDDEN`, `SELF`, `OWNER_LOCKED`.
 */
export async function removeTeamMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
): Promise<void> {
  await requireTeamAccess(client, userId, accountId, 'edit');
  await requireEditableMember(client, userId, accountId, memberUserId);
  const managed = new Set(await listManagedStoreIds(client, userId, accountId));
  const held = (await listAccountRoleAssignments(client, userId, accountId)).filter(
    (assignment) => assignment.userId === memberUserId,
  );
  if (held.some((assignment) => !managed.has(assignment.storeId))) {
    throw new TeamError('FORBIDDEN');
  }
  await runInTransaction(client, async (transaction) => {
    await removeMemberStoreRoles(transaction, userId, accountId, memberUserId);
    await removeAccountMember(transaction, userId, accountId, memberUserId);
  });
}

/**
 * Tells whether the person's invitation asked for two-factor and it is still off, so the
 * admin can send them to set it up instead of showing an empty account.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - One of their accounts.
 * @returns True while they are held back.
 * @see acceptInvitation - sets the condition.
 */
export async function isTwoFactorSetupRequired(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<boolean> {
  const member = await findAccountMember(client, userId, accountId);
  if (!member || member.role === 'owner' || !member.twoFactorRequired) return false;
  const [profile] = await listUserProfiles(client.db, [userId]);
  return !profile?.twoFactorEnabled;
}

/** What `transferAccountOwnership` takes (screen 09b). */
const TRANSFER_INPUT = z.object({
  newOwnerUserId: z.uuid(),
  /** The account's name, typed to confirm. */
  confirmation: z.string().max(200),
});

/** What `transferAccountOwnership` takes. */
export type TransferInput = z.input<typeof TRANSFER_INPUT>;

/**
 * Makes another member the owner (screen 09b). The previous owner becomes a member with the
 * Admin role in every store. Only an owner may do it, the new owner must use two-factor,
 * and the account's name must be typed exactly.
 *
 * @param client - The database client.
 * @param userId - The current owner.
 * @param accountId - The account.
 * @param input - The new owner and the typed confirmation.
 * @returns Resolves once transferred.
 * @throws TeamError `VALIDATION`, `NOT_FOUND`, `FORBIDDEN`, `SELF`, `OWNER_LOCKED`,
 *   `TWO_FACTOR_REQUIRED`, `CONFIRMATION_MISMATCH`.
 */
export async function transferAccountOwnership(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  input: TransferInput,
): Promise<void> {
  const { newOwnerUserId, confirmation } = parseTeamInput(TRANSFER_INPUT, input);
  const actor = z.uuid().safeParse(accountId).success
    ? await findAccountMember(client, userId, accountId)
    : null;
  if (!actor) throw new TeamError('NOT_FOUND');
  if (actor.role !== 'owner') throw new TeamError('FORBIDDEN');
  await requireEditableMember(client, userId, accountId, newOwnerUserId);
  const [profile] = await listUserProfiles(client.db, [newOwnerUserId]);
  if (!profile?.twoFactorEnabled) throw new TeamError('TWO_FACTOR_REQUIRED', 'newOwnerUserId');
  if (confirmation.trim() !== (await findAccountName(client, accountId))?.trim()) {
    throw new TeamError('CONFIRMATION_MISMATCH', 'confirmation');
  }
  const adminRoleId = await findTemplateRoleId(client, userId, accountId, 'admin');
  const storeIds = (await listAccountStoreNames(client, accountId)).map((store) => store.id);
  await runInTransaction(client, async (transaction) => {
    await setAccountMemberRole(transaction, userId, accountId, newOwnerUserId, 'owner');
    await setAccountMemberRole(transaction, userId, accountId, userId, 'member');
    await replaceMemberStoreRoles(transaction, {
      accountId,
      actorUserId: userId,
      memberUserId: userId,
      storeIds,
      assignments: storeIds.map((storeId) => ({ storeId, roleId: adminRoleId })),
    });
  });
}
