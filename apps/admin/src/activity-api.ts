/**
 * GraphQL operations of the activity log (screen 86) and the recent-activity card, typed for
 * the admin.
 * @module admin
 */
import type { AuditAction, AuditCategory } from '@zkzok/core/audit/catalog';
import { requestGraphql } from './graphql-client.ts';

/** One recorded action, its details parsed. */
export interface ActivityEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorType: string;
  readonly actorUserId: string | null;
  readonly actorName: string;
  readonly action: AuditAction;
  readonly category: AuditCategory;
  readonly storeIds: readonly string[];
  readonly details: Readonly<Record<string, unknown>>;
  readonly source: string;
  readonly ipMasked: string | null;
}

/** What screen 86 filters by. */
export interface ActivityFilter {
  readonly storeId?: string;
  readonly actorUserId?: string;
  readonly category?: AuditCategory;
  readonly periodDays?: number;
  readonly search?: string;
}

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
  const result = await requestGraphql<{
    activityLog: {
      events: (Omit<ActivityEvent, 'details'> & { details: string })[];
      nextCursor: string | null;
    };
  }>(
    'query ($id: ID!, $filter: ActivityFilterInput, $first: Int!, $after: String) { activityLog(accountId: $id, filter: $filter, first: $first, after: $after) { nextCursor events { id occurredAt actorType actorUserId actorName action category storeIds details source ipMasked } } }',
    { id: accountId, filter, first, after },
  );
  return {
    nextCursor: result.activityLog.nextCursor,
    events: result.activityLog.events.map((event) => ({
      ...event,
      details: JSON.parse(event.details) as Record<string, unknown>,
    })),
  };
}
