/**
 * Who receives a store's alerts (P4-09): the account's members whose access to the store
 * reaches the alert's area now (owners always), with their email and name. A member removed,
 * or whose role no longer reaches the area, is left out.
 * @module team
 */
import { runInPublicStoreContext, type DatabaseClient } from '@zkzok/db';
import { listAccountMemberRoles } from '../accounts/index.ts';
import { listUserProfiles } from '../identity/index.ts';
import { hasAccess, resolveStoreAccess, type PermissionArea } from '../permissions/index.ts';
import { readPublicStoreAccount } from '../stores/index.ts';

/** A person who receives a store's alert. */
export interface StoreAlertRecipient {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
}

/**
 * Lists the people of a store who see an area: the recipients of its alerts.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param area - The area the alert is about (`orders`, `products`).
 * @param knownAccountId - The store's account when the caller knows it (billing, P5-12: a
 *   store closed for its subscription is not public, and its people still hear of it).
 * @returns The recipients, or none for a store shoppers cannot see (without an account given).
 * @see resolveStoreAccess - each member's access, as the admin checks it.
 */
export async function listStoreAlertRecipients(
  client: DatabaseClient,
  storeId: string,
  area: PermissionArea,
  knownAccountId?: string,
): Promise<StoreAlertRecipient[]> {
  const accountId =
    knownAccountId ??
    (await runInPublicStoreContext(client, storeId, (tx) => readPublicStoreAccount(tx)))?.accountId;
  if (!accountId) return [];
  const members = await listAccountMemberRoles(client, accountId);
  const reached: string[] = [];
  for (const member of members) {
    const access = await resolveStoreAccess(client, member.userId, storeId);
    if (access && hasAccess(access.permissions[area], 'view')) reached.push(member.userId);
  }
  const profiles = await listUserProfiles(client.db, reached);
  return profiles.map((profile) => ({
    userId: profile.userId,
    email: profile.email,
    name: profile.name,
  }));
}
