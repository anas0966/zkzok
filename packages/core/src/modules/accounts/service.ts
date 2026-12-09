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

/**
 * Reads a person's role on an account, within that account's context.
 *
 * @param client - The database client (app role).
 * @param userId - The person.
 * @param accountId - The account.
 * @returns Their account role (`owner`), or `null` when they are not a member.
 * @see listUserAccountIds - their accounts.
 */
export async function findAccountMemberRole(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<AccountRole | null> {
  const [member] = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select({ role: accountMembers.role })
      .from(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, userId))),
  );
  return member?.role ?? null;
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

/** An account as its members see it. */
export interface AccountSummary {
  readonly id: string;
  readonly name: string;
}

/**
 * Lists the accounts a person belongs to, with their names, oldest membership first.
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
  const found: AccountSummary[] = [];
  for (const accountId of await listUserAccountIds(client, userId)) {
    const [account] = await runInTenantContext(client, { userId, accountId }, (tx) =>
      tx
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(eq(accounts.id, accountId)),
    );
    if (account) found.push(account);
  }
  return found;
}
