/**
 * Services of the audit module (P1-07): recording an action in the transaction that makes
 * it, recording security events on every account of the person, and reading the log with
 * filters and a cursor (screen 86). Other modules call these; nobody reads the table.
 * @module audit
 */
import { isIP } from 'node:net';
import {
  runInTenantContext,
  runInTransaction,
  type DatabaseClient,
  type TenantTransaction,
} from '@zkzok/db';
import {
  and,
  arrayContains,
  arrayOverlaps,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { listUserAccountIds } from '../accounts/index.ts';
import { listUserProfiles } from '../identity/index.ts';
import {
  listAuditCategoryActions,
  readAuditCategory,
  type AuditAction,
  type AuditActorType,
  type AuditCategory,
  type AuditSource,
  type SecurityAuditAction,
} from './catalog.ts';
import { auditEvents, type AuditDetails } from './schema.ts';

/** Who acted, and from where. */
export interface AuditActor {
  readonly type: AuditActorType;
  /** `null` for the platform itself. */
  readonly userId: string | null;
  readonly name: string;
  readonly source: AuditSource;
  /** Already masked (`maskIpAddress`), or `null`. */
  readonly ipMasked: string | null;
}

/** An action to record. */
export interface AuditEventInput {
  readonly accountId: string;
  /** The stores it concerns; empty or omitted for an account-wide action. */
  readonly storeIds?: readonly string[];
  readonly action: AuditAction;
  readonly details?: AuditDetails;
}

/** The request an action comes from (GraphQL context). */
export interface AuditOrigin {
  readonly userId: string;
  readonly name: string;
  /** The client's address, unmasked; it is masked before storing. */
  readonly ip: string | null;
}

/**
 * Hides the host part of an address: the last two parts of IPv4 (`94.249.x.x`), all but
 * the first two groups of IPv6 (`2001:db8:x`).
 *
 * @param ip - The client's address.
 * @returns The masked address, or `null` when there is none or it is not an address.
 */
export function maskIpAddress(ip: string | null | undefined): string | null {
  const address = ip?.trim().replace(/^::ffff:/iu, '') ?? '';
  const version = isIP(address);
  if (version === 4) return `${address.split('.').slice(0, 2).join('.')}.x.x`;
  if (version === 6) return `${address.split(':').slice(0, 2).join(':')}:x`;
  return null;
}

/**
 * Records one action. Pass the client of the transaction that makes the action, so both
 * commit or roll back together.
 *
 * @param client - The database client (a transaction's, from `runInTransaction`).
 * @param actor - Who acted and from where.
 * @param event - Account, stores, action and details.
 * @returns Resolves once written.
 * @throws Error when the database refuses it (the surrounding transaction then rolls back).
 * @see runAudited - the usual way in.
 */
export async function recordAuditEvent(
  client: DatabaseClient,
  actor: AuditActor,
  event: AuditEventInput,
): Promise<void> {
  await runInTenantContext(
    client,
    { accountId: event.accountId, ...(actor.userId ? { userId: actor.userId } : {}) },
    (tx) => writeAuditEvent(tx, actor, event),
  );
}

/** The platform acting on its own (renewals, a provider's webhook, a review's outcome). */
export const SYSTEM_AUDIT_ACTOR: AuditActor = {
  type: 'system',
  userId: null,
  name: '',
  source: 'system',
  ipMasked: null,
};

/**
 * Records what the platform did on its own, in the transaction that did it (P5-14: billing's
 * renewals and locks), so both commit or roll back together. The transaction must be the
 * event's account's (`app.account_id` set to it); the database refuses another.
 *
 * @param tx - The account's transaction.
 * @param event - Account, stores, action and details.
 * @returns Resolves once written.
 * @throws Error when the database refuses it.
 * @see recordAuditEvent - the same from a client.
 */
export async function recordSystemAuditEvent(
  tx: TenantTransaction,
  event: AuditEventInput,
): Promise<void> {
  await writeAuditEvent(tx, SYSTEM_AUDIT_ACTOR, event);
}

/**
 * Writes one event row.
 *
 * @param tx - A transaction of the event's account.
 * @param actor - Who acted and from where.
 * @param event - Account, stores, action and details.
 */
async function writeAuditEvent(
  tx: TenantTransaction,
  actor: AuditActor,
  { accountId, storeIds = [], action, details = {} }: AuditEventInput,
): Promise<void> {
  await tx.insert(auditEvents).values({
    accountId,
    storeIds: [...new Set(storeIds)],
    actorType: actor.type,
    actorUserId: actor.userId,
    actorName: actor.name,
    action,
    category: readAuditCategory(action),
    details,
    source: actor.source,
    ipMasked: actor.ipMasked,
  });
}

/** How many names an event keeps; the rest are only counted. */
const AUDIT_NAME_LIMIT = 5;

/**
 * Keeps an event's list of names short: how many there were, and the first five (P2-11),
 * so deleting a thousand products does not write a thousand titles.
 *
 * @param names - Titles or names of what the action touched.
 * @returns The count and the first names.
 */
export function buildAuditNameList(names: readonly string[]): {
  readonly count: number;
  readonly names: string[];
} {
  return { count: names.length, names: names.slice(0, AUDIT_NAME_LIMIT) };
}

/**
 * Runs an action and records what it did, in one transaction: if either fails, neither
 * remains.
 *
 * @param client - The database client.
 * @param origin - The signed-in person and their address.
 * @param work - The action; receives the transaction's client to pass to the services.
 * @param describe - Turns the action's result into the events to record (it may read
 *   through the same client, e.g. names).
 * @returns What the action returned.
 * @throws Whatever the action or the recording throws, after rolling both back.
 * @see recordAuditEvent - each event.
 */
export async function runAudited<T>(
  client: DatabaseClient,
  origin: AuditOrigin,
  work: (client: DatabaseClient) => Promise<T>,
  describe: (
    result: T,
    client: DatabaseClient,
  ) =>
    | AuditEventInput
    | readonly AuditEventInput[]
    | Promise<AuditEventInput | readonly AuditEventInput[]>,
): Promise<T> {
  const actor: AuditActor = {
    type: 'user',
    userId: origin.userId,
    name: origin.name,
    source: 'web',
    ipMasked: maskIpAddress(origin.ip),
  };
  return runInTransaction(client, async (transaction) => {
    const result = await work(transaction);
    const described = await describe(result, transaction);
    const events = 'action' in described ? [described] : described;
    for (const event of events) {
      await recordAuditEvent(transaction, actor, event);
    }
    return result;
  });
}

/** A security event about a person (identity reports it; see `recordSecurityEvent`). */
export interface SecurityEventInput {
  readonly userId: string;
  readonly action: SecurityAuditAction;
  /** The client's address, unmasked. */
  readonly ip: string | null;
  readonly details?: AuditDetails;
}

/**
 * Records a security event on every account the person belongs to, so each account's
 * owners see it (screen 86, "Failed sign-in"). A person in no account leaves no trace.
 *
 * @param client - The database client.
 * @param event - The person, the action, their address and details.
 * @returns How many accounts it was recorded on.
 * @see createIdentityAuth - reports these through `recordSecurityEvent`.
 */
export async function recordUserSecurityEvent(
  client: DatabaseClient,
  { userId, action, ip, details = {} }: SecurityEventInput,
): Promise<number> {
  const accountIds = await listUserAccountIds(client, userId);
  if (accountIds.length === 0) return 0;
  const [profile] = await listUserProfiles(client.db, [userId]);
  const actor: AuditActor = {
    type: 'user',
    userId,
    name: profile?.name ?? '',
    source: 'web',
    ipMasked: maskIpAddress(ip),
  };
  await runInTransaction(client, async (transaction) => {
    for (const accountId of accountIds) {
      await recordAuditEvent(transaction, actor, { accountId, action, details });
    }
  });
  return accountIds.length;
}

/** One event as screen 86 lists it. */
export type AuditEvent = typeof auditEvents.$inferSelect;

/** What screen 86 filters by. */
export interface AuditEventFilters {
  /** Only events touching these stores; `null` for every event (account owners). */
  readonly visibleStoreIds: readonly string[] | null;
  readonly storeId?: string | null;
  readonly actorUserId?: string | null;
  readonly category?: AuditCategory | null;
  /** Events from this moment on. */
  readonly since?: Date | null;
  /** Matched against the actor's name and the event's details. */
  readonly search?: string | null;
  /** The `nextCursor` of the previous page. */
  readonly after?: string | null;
  /** Page size, 1–100. */
  readonly limit: number;
}

/** A page of events. */
export interface AuditEventPage {
  readonly events: readonly AuditEvent[];
  /** Pass as `after` for the next page; `null` on the last one. */
  readonly nextCursor: string | null;
}

/** A cursor: the last event's time and id. */
const CURSOR = z.tuple([z.iso.datetime(), z.uuid()]);

/**
 * Encodes the position after an event.
 *
 * @param event - The page's last event.
 * @returns The opaque cursor.
 */
function encodeAuditCursor(event: AuditEvent): string {
  return Buffer.from(JSON.stringify([event.occurredAt.toISOString(), event.id])).toString(
    'base64url',
  );
}

/**
 * Decodes a cursor; anything malformed reads as "from the start".
 *
 * @param cursor - The cursor.
 * @returns The time and id, or `null`.
 */
function decodeAuditCursor(cursor: string | null | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const parsed = CURSOR.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Escapes `%`, `_` and `\` for a LIKE pattern.
 *
 * @param text - What the person typed.
 * @returns The text, matched literally.
 */
function escapeLikePattern(text: string): string {
  return text.replaceAll(/[\\%_]/gu, (character) => `\\${character}`);
}

/**
 * Reads an account's log, newest first, with screen 86's filters and a cursor. The caller
 * has checked the asker may see the log ("settings: view") and passes the stores they see.
 *
 * @param client - The database client.
 * @param userId - Who asks.
 * @param accountId - The account.
 * @param filters - Visible stores, filters, cursor and page size.
 * @returns A page of events.
 * @see recordAuditEvent - what writes them.
 */
export async function listAuditEvents(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  filters: AuditEventFilters,
): Promise<AuditEventPage> {
  if (filters.visibleStoreIds?.length === 0) return { events: [], nextCursor: null };
  const limit = Math.min(Math.max(Math.trunc(filters.limit), 1), 100);
  const cursor = decodeAuditCursor(filters.after);
  const search = filters.search?.trim();
  const conditions = [
    eq(auditEvents.accountId, accountId),
    filters.visibleStoreIds
      ? arrayOverlaps(auditEvents.storeIds, [...filters.visibleStoreIds])
      : undefined,
    filters.storeId ? arrayContains(auditEvents.storeIds, [filters.storeId]) : undefined,
    filters.actorUserId ? eq(auditEvents.actorUserId, filters.actorUserId) : undefined,
    // By the type's actions, not the stored category: rows written before an area had its own
    // type (P5-14) keep `store`.
    filters.category
      ? inArray(auditEvents.action, listAuditCategoryActions(filters.category))
      : undefined,
    filters.since ? gte(auditEvents.occurredAt, filters.since) : undefined,
    search
      ? or(
          ilike(auditEvents.actorName, `%${escapeLikePattern(search)}%`),
          ilike(sql`${auditEvents.details}::text`, `%${escapeLikePattern(search)}%`),
        )
      : undefined,
    cursor
      ? sql`(${auditEvents.occurredAt}, ${auditEvents.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`
      : undefined,
  ];
  const rows = await runInTenantContext(client, { userId, accountId }, (tx) =>
    tx
      .select()
      .from(auditEvents)
      .where(and(...conditions))
      .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
      .limit(limit + 1),
  );
  const events = rows.slice(0, limit);
  const last = events.at(-1);
  return { events, nextCursor: rows.length > limit && last ? encodeAuditCursor(last) : null };
}
