/**
 * Services of the accounts module: creating an account with its owner, and finding the
 * accounts a person belongs to. Other modules use these, never the tables (ADR-0014).
 * @module accounts
 */
import { randomUUID } from 'node:crypto';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { asc, eq } from 'drizzle-orm';
import { accountMembers, accounts } from './schema.ts';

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
