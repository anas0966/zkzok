/**
 * The audit step of a GraphQL mutation (P2-11): run the action for the signed-in person and
 * record what it did in the same transaction, or nothing when the action changed nothing
 * worth recording. Store mutations add the store through `runStoreAudited`.
 * @module audit
 */
import type { DatabaseClient } from '@zkzok/db';
import {
  readAuditOrigin,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { runAudited, type AuditEventInput } from './service.ts';

/**
 * Runs an action for the signed-in person and records the event `describe` gives.
 *
 * @param context - The request context.
 * @param work - The action; receives the transaction's client and the person.
 * @param describe - The event for the action's result (it may read through the same
 *   client), or `null` to record nothing.
 * @returns What the action returned.
 * @throws GraphQLError when the action is refused; nothing is recorded then.
 * @see runAudited - the transaction.
 */
export async function runAccountAudited<T>(
  context: GraphqlContext,
  work: (client: DatabaseClient, userId: string) => Promise<T>,
  describe: (
    result: T,
    client: DatabaseClient,
    userId: string,
  ) =>
    | AuditEventInput
    | readonly AuditEventInput[]
    | null
    | Promise<AuditEventInput | readonly AuditEventInput[] | null>,
): Promise<T> {
  const signedIn = requireViewer(context);
  const { userId } = signedIn.viewer;
  return runAudited(
    signedIn.database,
    readAuditOrigin(signedIn),
    (client) => work(client, userId),
    async (result, client) => (await describe(result, client, userId)) ?? [],
  ).catch(rethrowAsGraphqlError);
}
