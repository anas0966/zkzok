/**
 * Errors and access checks of the imports module (P2-10): every service needs
 * `products: edit` in the store, as importing writes the catalog.
 * @module imports
 */
import type { DatabaseClient } from '@zkzok/db';
import { ServiceError } from '../../errors.ts';
import { resolveStoreAreaScope, type StoreAreaScope } from '../permissions/index.ts';

/**
 * Why an import request was refused. `INVALID_FILE` names the problem in `field`
 * (`unreadable`, `empty`, `too_many_rows`, `too_many_columns`, `too_large`, `not_uploaded`).
 */
export type ImportErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'INVALID_STATE' | 'INVALID_FILE';

/** A refused import request. */
export class ImportError extends ServiceError<ImportErrorCode> {}

/**
 * Checks the person may import into the store (products: edit), or refuses.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read an import, edit to change or run one.
 * @returns The store's scope.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function requireImportAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: 'view' | 'edit',
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'products', required);
  if (typeof scope === 'string') throw new ImportError(scope);
  return scope;
}
