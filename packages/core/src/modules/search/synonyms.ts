/**
 * A store's search synonyms (P5-11, screen 97b): listing, adding, editing and deleting its
 * groups of words. Every write notes all the store's products for indexing in the same
 * transaction, so their documents are built again with the new words within a minute.
 * Reading needs `onlineStore: view`, writing `onlineStore: edit`, and nothing is written in an
 * archived store.
 * @module search
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { count, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import { recordStoreSearchChanges } from './indexer.ts';
import { storeSearchSynonyms } from './schema.ts';
import {
  parseSynonymIds,
  parseSynonymWords,
  SearchSynonymError,
  SYNONYM_LIMITS,
} from './synonym-rules.ts';

/** A group of words that find each other, as screen 97b lists it. */
export interface SearchSynonymGroup {
  readonly id: string;
  readonly words: readonly string[];
  readonly updatedAt: Date;
}

/** The columns screen 97b reads. */
const GROUP_COLUMNS = {
  id: storeSearchSynonyms.id,
  words: storeSearchSynonyms.words,
  updatedAt: storeSearchSynonyms.updatedAt,
};

/**
 * Checks the person's access to the store's synonyms and opens the store's context.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @param work - What runs in the store's transaction.
 * @returns What the work returns.
 * @throws SearchSynonymError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function runInSynonymScope<T>(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'onlineStore', required);
  if (typeof scope === 'string') throw new SearchSynonymError(scope);
  return runInTenantContext(client, scope.context, work);
}

/**
 * Lists the store's synonym groups, last edited first (at most 500, the store's limit).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs onlineStore: view).
 * @param storeId - The store.
 * @returns The groups.
 * @throws SearchSynonymError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listSearchSynonyms(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<SearchSynonymGroup[]> {
  return runInSynonymScope(client, userId, storeId, 'view', (tx) =>
    tx
      .select(GROUP_COLUMNS)
      .from(storeSearchSynonyms)
      .orderBy(desc(storeSearchSynonyms.updatedAt), desc(storeSearchSynonyms.id))
      .limit(SYNONYM_LIMITS.groupsPerStore),
  );
}

/**
 * Reads one of the store's groups.
 *
 * @param tx - The store's transaction.
 * @param groupId - The group.
 * @returns The group.
 * @throws SearchSynonymError `NOT_FOUND`.
 */
async function requireSynonymGroup(
  tx: TenantTransaction,
  groupId: string,
): Promise<SearchSynonymGroup> {
  // An id that is not a UUID is no group of the store (and no query error).
  if (!z.uuid().safeParse(groupId).success) throw new SearchSynonymError('NOT_FOUND');
  const [row] = await tx
    .select(GROUP_COLUMNS)
    .from(storeSearchSynonyms)
    .where(eq(storeSearchSynonyms.id, groupId));
  if (!row) throw new SearchSynonymError('NOT_FOUND');
  return row;
}

/**
 * Adds a group of words that find each other.
 *
 * @param client - The database client.
 * @param userId - Who adds it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param words - Two to twenty words.
 * @returns The group.
 * @throws SearchSynonymError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `LIMIT_REACHED`.
 * @see recordStoreSearchChanges - the store's products indexed again.
 */
export async function createSearchSynonyms(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  words: readonly string[],
): Promise<SearchSynonymGroup> {
  const parsed = parseSynonymWords(words);
  return runInSynonymScope(client, userId, storeId, 'edit', async (tx) => {
    const [existing] = await tx.select({ total: count() }).from(storeSearchSynonyms);
    if ((existing?.total ?? 0) >= SYNONYM_LIMITS.groupsPerStore) {
      throw new SearchSynonymError('LIMIT_REACHED');
    }
    const [created] = await tx
      .insert(storeSearchSynonyms)
      .values({ storeId, words: parsed })
      .returning(GROUP_COLUMNS);
    if (!created) throw new Error('Synonym group was not created.');
    await recordStoreSearchChanges(tx, storeId);
    return created;
  });
}

/**
 * Saves a group's words.
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param groupId - The group.
 * @param words - Two to twenty words.
 * @returns The group.
 * @throws SearchSynonymError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see recordStoreSearchChanges - the store's products indexed again.
 */
export async function updateSearchSynonyms(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  groupId: string,
  words: readonly string[],
): Promise<SearchSynonymGroup> {
  const parsed = parseSynonymWords(words);
  return runInSynonymScope(client, userId, storeId, 'edit', async (tx) => {
    await requireSynonymGroup(tx, groupId);
    await tx
      .update(storeSearchSynonyms)
      .set({ words: parsed, updatedAt: new Date() })
      .where(eq(storeSearchSynonyms.id, groupId));
    await recordStoreSearchChanges(tx, storeId);
    return requireSynonymGroup(tx, groupId);
  });
}

/**
 * Deletes groups; ids not in the store are ignored.
 *
 * @param client - The database client.
 * @param userId - Who deletes them (needs onlineStore: edit).
 * @param storeId - The store.
 * @param groupIds - The groups (up to 100).
 * @returns The groups deleted.
 * @throws SearchSynonymError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see recordStoreSearchChanges - the store's products indexed again.
 */
export async function deleteSearchSynonyms(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  groupIds: readonly string[],
): Promise<SearchSynonymGroup[]> {
  const ids = parseSynonymIds(groupIds);
  return runInSynonymScope(client, userId, storeId, 'edit', async (tx) => {
    const deleted = await tx
      .delete(storeSearchSynonyms)
      .where(inArray(storeSearchSynonyms.id, ids))
      .returning(GROUP_COLUMNS);
    if (deleted.length > 0) await recordStoreSearchChanges(tx, storeId);
    return deleted;
  });
}
