/**
 * GraphQL operations of the activity log (screen 86) and the recent-activity card, typed for
 * the admin.
 * @module admin
 */
import type { AuditAction } from '@zkzok/core/audit/catalog';
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const ACTIVITY_LOG = parseGraphql(`
  query ActivityLog($id: ID!, $filter: ActivityFilterInput, $first: Int!, $after: String) {
    activityLog(accountId: $id, filter: $filter, first: $first, after: $after) {
      nextCursor
      events {
        id occurredAt actorType actorUserId actorName action category storeIds details source ipMasked
      }
    }
  }
`);

/** An event as the API sends it (details as JSON text). */
type RawActivityEvent = ResultOf<typeof ACTIVITY_LOG>['activityLog']['events'][number];

/** One recorded action, its action narrowed and its details parsed. */
export type ActivityEvent = Omit<RawActivityEvent, 'action' | 'details'> & {
  readonly action: AuditAction;
  readonly details: Readonly<Record<string, unknown>>;
};

/** What screen 86 filters by. */
export type ActivityFilter = NonNullable<VariablesOf<typeof ACTIVITY_LOG>['filter']>;

/** A page of events and where the next one starts. */
export interface ActivityPage {
  readonly events: readonly ActivityEvent[];
  readonly nextCursor: string | null;
}

/**
 * Reads a page of the account's activity log, newest first.
 *
 * @param accountId - The account.
 * @param filter - Store, person, type, period, text.
 * @param first - Page size (at most 100).
 * @param after - The previous page's `nextCursor`.
 * @returns The page.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`.
 */
export async function fetchActivityPage(
  accountId: string,
  filter: ActivityFilter,
  first: number,
  after: string | null,
): Promise<ActivityPage> {
  const { activityLog } = await requestGraphql(ACTIVITY_LOG, {
    id: accountId,
    filter,
    first,
    after,
  });
  return {
    nextCursor: activityLog.nextCursor,
    events: activityLog.events.map((event) => ({
      ...event,
      // The API's catalog of actions; an unknown one shows its code.
      action: event.action as AuditAction,
      details: JSON.parse(event.details) as Record<string, unknown>,
    })),
  };
}
