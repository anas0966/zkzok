/**
 * The shared step of the catalog's delete mutations (P2-09): delete, then hand the images the
 * deleted items released to a cleanup job, and answer how many were deleted.
 * @module catalog
 */
import type { DatabaseClient } from '@zkzok/db';
import {
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { startMediaCleanup } from '../jobs/index.ts';
import type { CatalogDeletion } from './service.ts';

/**
 * Runs a catalog deletion for the signed-in person, then starts the cleanup of the images it
 * released (the deletion stands even when no job can start).
 *
 * @param context - The request context.
 * @param storeId - The store.
 * @param ids - The items to delete.
 * @param remove - The service that deletes them (`deleteProducts`, `deleteCollections`).
 * @returns How many were deleted.
 * @throws GraphQLError when the deletion is refused.
 * @see startMediaCleanup - the cleanup job.
 */
export async function runCatalogDeletion(
  context: GraphqlContext,
  storeId: string,
  ids: readonly (string | number)[],
  remove: (
    client: DatabaseClient,
    userId: string,
    storeId: string,
    ids: readonly string[],
  ) => Promise<CatalogDeletion>,
): Promise<number> {
  const signedIn = requireViewer(context);
  const deletion = await remove(
    signedIn.database,
    signedIn.viewer.userId,
    storeId,
    ids.map(String),
  ).catch(rethrowAsGraphqlError);
  await startMediaCleanup(
    signedIn.database,
    context.jobs,
    signedIn.viewer.userId,
    storeId,
    deletion.releasedMediaIds,
  );
  return deletion.deleted;
}
