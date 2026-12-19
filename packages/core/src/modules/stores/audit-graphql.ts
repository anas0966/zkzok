/**
 * The audit step of a store's mutations (P2-11): run the action and record it on the store's
 * account, tagged with the store, in one transaction. Catalog, inventory and imports use it,
 * so every store event is written the same way.
 * @module stores
 */
import type { DatabaseClient } from '@zkzok/db';
import type { GraphqlContext } from '../../graphql/builder.ts';
import { runAccountAudited, type AuditAction, type AuditDetails } from '../audit/index.ts';
import { readStoreAuditTarget } from './service.ts';

/** What a store action records: its action and details (the store's name is added). */
export interface StoreAuditEntry {
  readonly action: AuditAction;
  readonly details?: AuditDetails;
}

/**
 * Runs a store action for the signed-in person and records it, or records nothing when
 * `describe` answers `null` (e.g. a save that changed no price). One action may record
 * several entries (a save that changes the password and the trackers).
 *
 * @param context - The request context.
 * @param storeId - The store.
 * @param work - The action; receives the transaction's client and the person.
 * @param describe - What to record for the action's result, or `null`.
 * @returns What the action returned.
 * @throws GraphQLError when the action is refused; nothing is recorded then.
 * @see runAccountAudited - the transaction.
 * @see readStoreAuditTarget - the account, the store and its name.
 */
export async function runStoreAudited<T>(
  context: GraphqlContext,
  storeId: string,
  work: (client: DatabaseClient, userId: string) => Promise<T>,
  describe: (result: T) => StoreAuditEntry | readonly StoreAuditEntry[] | null,
): Promise<T> {
  return runAccountAudited(context, work, async (result, client, userId) => {
    const described = describe(result);
    const entries = described === null ? [] : 'action' in described ? [described] : described;
    if (entries.length === 0) return null;
    const target = await readStoreAuditTarget(client, userId, storeId);
    return entries.map((entry) => ({
      ...target,
      action: entry.action,
      details: { ...target.details, ...entry.details },
    }));
  });
}
