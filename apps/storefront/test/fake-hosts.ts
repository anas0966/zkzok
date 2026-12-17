// A `STORE_HOSTS` table in memory, for the handler's tests.
import { buildStoreHostKey, type StoreHostTable } from '../src/hosts.ts';

export const STORE_ID = '01a28069-8da3-74ed-bb1d-28ca6d8faf66';

/**
 * Creates a table holding the given rows.
 *
 * @param rows - Rows by host; a string is stored as is (to test malformed rows).
 * @returns The table and the keys it was asked for.
 */
export function createFakeHostTable(rows: Record<string, unknown>): StoreHostTable & {
  readonly reads: string[];
} {
  const values = new Map(Object.entries(rows).map(([host, row]) => [buildStoreHostKey(host), row]));
  const reads: string[] = [];
  return {
    reads,
    get: (key) => {
      reads.push(key);
      return Promise.resolve(values.get(key) ?? null);
    },
  };
}
