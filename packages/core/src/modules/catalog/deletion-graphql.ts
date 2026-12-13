/**
 * The shared step of the catalog's delete mutations (P2-09): delete and record it in the audit
 * log (P2-11), then hand the images the deleted items released to a cleanup job, and answer
 * how many were deleted.
 * @module catalog
 */
import type { DatabaseClient } from '@zkzok/db';
import { requireViewer, type GraphqlContext } from '../../graphql/builder.ts';
import { buildAuditNameList } from '../audit/index.ts';
import { startMediaCleanup } from '../jobs/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import type { CatalogDeletion } from './service.ts';

/**
 * Runs a catalog deletion for the signed-in person and records it with the titles deleted (in
 * one transaction), then starts the cleanup of the images it released (the deletion stands
 * even when no job can start).
 *
 * @param context - The request context.
 * @param storeId - The store.
 * @param ids - The items to delete.
 * @param action - What the log calls it (`product.deleted`, `product.collectionsDeleted`).
 * @param remove - The service that deletes them (`deleteProducts`, `deleteCollections`).
 * @returns How many were deleted.
 * @throws GraphQLError when the deletion is refused.
 * @see startMediaCleanup - the cleanup job.
 * @see runStoreAudited - the record.
 */
export async function runCatalogDeletion(
  context: GraphqlContext,
  storeId: string,
  ids: readonly (string | number)[],
  action: 'product.deleted' | 'product.collectionsDeleted',
  remove: (
    client: DatabaseClient,
    userId: string,
    storeId: string,
    ids: readonly string[],
  ) => Promise<CatalogDeletion>,
): Promise<number> {
  const signedIn = requireViewer(context);
  const deletion = await runStoreAudited(
    context,
    storeId,
    (client, userId) => remove(client, userId, storeId, ids.map(String)),
    (result) =>
      result.deleted === 0 ? null : { action, details: buildAuditNameList(result.titles) },
  );
  await startMediaCleanup(
    signedIn.database,
    context.jobs,
    signedIn.viewer.userId,
    storeId,
    deletion.releasedMediaIds,
  );
  return deletion.deleted;
}
