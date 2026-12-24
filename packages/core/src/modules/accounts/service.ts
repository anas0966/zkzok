/**
 * Services of the accounts module: creating an account with its owner, and finding the
 * accounts a person belongs to. Other modules use these, never the tables (ADR-0014).
 * @module accounts
 */
import { randomUUID } from 'node:crypto';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, asc, eq } from 'drizzle-orm';
import { accountMembers, accounts, type AccountRole } from './schema.ts';

/** What `createAccountForOwner` needs. */
export interface NewAccount {
  /** The person who creates it and becomes its owner. */
  readonly ownerUserId: string;
  /** Shown in the account hub; editable later (screen 83). */
  readonly name: string;
}

/**
 * Creates an account and makes the person its owner, in one transaction under the new
 * account's own context (RLS checks the rows belong to it).
 *
 * @param client - The database client (app role).
 * @param input - Owner and name.
 * @returns The new account's id.
 * @throws Error when the database refuses the rows.
 * @see listUserAccountIds - finds it again.
 */
export async function createAccountForOwner(
  client: DatabaseClient,
  { ownerUserId, name }: NewAccount,
): Promise<string> {
  const accountId = randomUUID();
  await runInTenantContext(client, { userId: ownerUserId, accountId }, async (tx) => {
    await tx.insert(accounts).values({ id: accountId, name: name.trim() });
    await tx.insert(accountMembers).values({ accountId, userId: ownerUserId, role: 'owner' });
  });
  return accountId;
}

/**
 * Lists the accounts a person belongs to, oldest membership first, reading only their own
 * membership rows (user context, no account chosen yet).
 *
 * @param client - The database client (app role).
 * @param userId - The person.
 * @returns Account ids.
 * @see createAccountForOwner - creates the first one.
 */
export async function listUserAccountIds(
  client: DatabaseClient,
  userId: string,
): Promise<string[]> {
  const rows = await runInTenantContext(client, { userId }, (tx) =>
    tx
      .select({ accountId: accountMembers.accountId })
      .from(accountMembers)
      .where(eq(accountMembers.userId, userId))
      .orderBy(asc(accountMembers.createdAt)),
  );
  return rows.map((row) => row.accountId);
}

/** A person's standing in an account. */
export interface AccountMember {
  readonly userId: string;
  readonly role: AccountRole;
  /** No store access until they turn two-factor on (set by their invitation). */
  readonly twoFactorRequired: boolean;
  readonly createdAt: Date;
}

/** The columns every membership read returns. */
const MEMBER_COLUMNS = {
  userId: accountMembers.userId,
  role: accountMembers.role,
  twoFactorRequired: accountMembers.twoFactorRequired,
  createdAt: accountMembers.createdAt,
};

/**
 * Reads a person's membership of an account, within that account's context.
 *
 * @param client - The database client (app role).
 * @param userId - The person.
 * @param accountId - The account.
 * @returns Their membership, or `null` when they are not a member.
 * @see findAccountMemberRole - the role alone.
 */
export async function findAccountMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<AccountMember | null> {
  const [member] = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select(MEMBER_COLUMNS)
      .from(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, userId))),
  );
  return member ?? null;
}

/**
 * Reads a person's role on an account, within that account's context.
 *
 * @param client - The database client (app role).
 * @param userId - The person.
 * @param accountId - The account.
 * @returns Their account role (`owner`), or `null` when they are not a member.
 * @see findAccountMember - the whole membership.
 */
export async function findAccountMemberRole(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<AccountRole | null> {
  return (await findAccountMember(client, userId, accountId))?.role ?? null;
}

/**
 * Lists an account's members, oldest first. The caller checks the asker may see the team.
 *
 * @param client - The database client (app role).
 * @param userId - Who asks (a member).
 * @param accountId - The account.
 * @returns The memberships.
 * @see listTeamMembers - the team list built on it.
 */
export async function listAccountMembers(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<AccountMember[]> {
  return runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select(MEMBER_COLUMNS)
      .from(accountMembers)
      .where(eq(accountMembers.accountId, accountId))
      .orderBy(asc(accountMembers.createdAt)),
  );
}

/**
 * Lists an account's members for the platform's own use (the store alerts' recipients,
 * P4-09), without a person asking.
 *
 * @param client - The database client (app role).
 * @param accountId - The account.
 * @returns Each member's person and role.
 * @see listAccountMembers - the same, for a member asking.
 */
export async function listAccountMemberRoles(
  client: DatabaseClient,
  accountId: string,
): Promise<{ readonly userId: string; readonly role: AccountRole }[]> {
  return runInTenantContext(client, { accountId }, (tx) =>
    tx
      .select({ userId: accountMembers.userId, role: accountMembers.role })
      .from(accountMembers)
      .where(eq(accountMembers.accountId, accountId)),
  );
}

/** What `addAccountMember` needs. */
export interface NewAccountMember {
  readonly accountId: string;
  readonly userId: string;
  readonly role: AccountRole;
  readonly twoFactorRequired: boolean;
}

/**
 * Adds a person to an account (accepting an invitation). The caller has checked the
 * invitation; nothing changes when they are already a member.
 *
 * @param client - The database client (app role).
 * @param member - Account, person, role and the two-factor condition.
 * @returns True when they were added, false when they already belonged.
 * @see acceptInvitation - the only caller.
 */
export async function addAccountMember(
  client: DatabaseClient,
  { accountId, userId, role, twoFactorRequired }: NewAccountMember,
): Promise<boolean> {
  const added = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .insert(accountMembers)
      .values({ accountId, userId, role, twoFactorRequired })
      .onConflictDoNothing()
      .returning({ id: accountMembers.id }),
  );
  return added.length > 0;
}

/**
 * Removes a person from an account. The caller checks the right to do so.
 *
 * @param client - The database client (app role).
 * @param userId - Who removes them.
 * @param accountId - The account.
 * @param memberUserId - The person leaving.
 * @returns Resolves once removed.
 * @see removeTeamMember - the checks.
 */
export async function removeAccountMember(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
): Promise<void> {
  await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .delete(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, memberUserId))),
  );
}

/**
 * Changes a person's role on an account (ownership transfer). The caller checks the right.
 *
 * @param client - The database client (app role).
 * @param userId - Who changes it.
 * @param accountId - The account.
 * @param memberUserId - The person.
 * @param role - Their new role.
 * @returns Resolves once changed.
 * @see transferAccountOwnership - the checks.
 */
export async function setAccountMemberRole(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  memberUserId: string,
  role: AccountRole,
): Promise<void> {
  await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .update(accountMembers)
      .set({ role })
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, memberUserId))),
  );
}

/**
 * Reads an account's name in its own context, for someone who is not a member yet (an
 * invitation's preview and email). The caller has proven the link to the account.
 *
 * @param client - The database client (app role).
 * @param accountId - The account.
 * @returns Its name, or `null` when it does not exist.
 * @see listUserAccounts - for members.
 */
export async function findAccountName(
  client: DatabaseClient,
  accountId: string,
): Promise<string | null> {
  const [account] = await runInTenantContext(client, { accountId }, (tx) =>
    tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId)),
  );
  return account?.name ?? null;
}

/**
 * Counts an account's owners (screen 85 shows it next to the Owner role).
 *
 * @param client - The database client (app role).
 * @param userId - Who is asking (a member of the account).
 * @param accountId - The account.
 * @returns How many owners it has.
 */
export async function countAccountOwners(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<number> {
  const rows = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ id: accountMembers.id })
      .from(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.role, 'owner'))),
  );
  return rows.length;
}

/** An account as its members see it, with the person's standing in it. */
export interface AccountSummary {
  readonly id: string;
  readonly name: string;
  /** The person's account role (`owner` or `member`). */
  readonly role: AccountRole;
  /** Whether the account requires this member to use two-factor. */
  readonly twoFactorRequired: boolean;
}

/**
 * Lists the accounts a person belongs to, with their names and the person's role, oldest
 * membership first, in one query (P2-01): the members' read policy on `accounts` lets the
 * person read them without choosing one.
 *
 * @param client - The database client (app role).
 * @param userId - The person.
 * @returns The accounts.
 * @see listUserAccountIds - ids only.
 */
export async function listUserAccounts(
  client: DatabaseClient,
  userId: string,
): Promise<AccountSummary[]> {
  return runInTenantContext(client, { userId }, (tx) =>
    tx
      .select({
        id: accounts.id,
        name: accounts.name,
        role: accountMembers.role,
        twoFactorRequired: accountMembers.twoFactorRequired,
      })
      .from(accountMembers)
      .innerJoin(accounts, eq(accounts.id, accountMembers.accountId))
      .where(eq(accountMembers.userId, userId))
      .orderBy(asc(accountMembers.createdAt)),
  );
}
