/**
 * The event outbox's services (P4-02a, ADR-0028): services write an event in their own
 * transaction; the worker registers its consumers, claims due deliveries, and finishes them.
 * Everything goes through the owner's functions of migration 0046.
 * @module events
 */
import type { DatabaseClient, TenantTransaction } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { OUTBOX_PAYLOAD_MAX_BYTES, isOutboxEventKind } from './rules.ts';

/** The channel `record_outbox_event` notifies on. */
export const OUTBOX_EVENT_CHANNEL = 'outbox_events';

/** An event as a service writes it. */
export interface OutboxEventInput {
  /** E.g. `order.created` (`isOutboxEventKind`). */
  readonly kind: string;
  /** Ids and small facts only, never personal data; at most 8KB of JSON. */
  readonly payload: Readonly<Record<string, unknown>>;
}

/** A delivery a consumer claimed: the event, and how many attempts this one makes. */
export interface OutboxDelivery {
  readonly deliveryId: number;
  readonly eventId: number;
  readonly storeId: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
  /** Attempts so far, this one included. */
  readonly attempts: number;
  readonly createdAt: Date;
}

/** Where a delivery stands, for the worker's checks and the tests. */
export interface OutboxDeliveryState {
  readonly deliveryId: number;
  readonly eventId: number;
  readonly status: 'pending' | 'running' | 'delivered' | 'failed';
  readonly attempts: number;
  readonly nextAt: Date;
  readonly lastError: string | null;
}

/**
 * Writes an event in the caller's transaction, with a delivery for each consumer that wants
 * its kind: it commits or rolls back with the service's own changes.
 *
 * @param tx - The service's transaction (`runInTenantContext`), for `storeId`.
 * @param storeId - The store the event belongs to; the database refuses another one.
 * @param event - Kind and payload.
 * @returns The event's id.
 * @throws Error for a malformed kind, a payload too big, or another store.
 * @see reserveOutboxDeliveries - the worker's side.
 */
export async function recordOutboxEvent(
  tx: TenantTransaction,
  storeId: string,
  event: OutboxEventInput,
): Promise<number> {
  if (!isOutboxEventKind(event.kind)) throw new Error(`Invalid outbox event kind: ${event.kind}`);
  const payload = JSON.stringify(event.payload);
  if (Buffer.byteLength(payload) > OUTBOX_PAYLOAD_MAX_BYTES)
    throw new Error(`Outbox event payload too big: ${event.kind}`);
  const [row] = await tx.execute<{ id: string }>(
    sql`select record_outbox_event(${storeId}::uuid, ${event.kind}, ${payload}::jsonb) as id`,
  );
  return Number(row?.id);
}

/**
 * Registers (or updates) a consumer and the kinds it wants: events written from now on get
 * a delivery for it.
 *
 * @param client - The database client.
 * @param name - The consumer's stable name, e.g. `order-emails`.
 * @param kinds - The event kinds it handles.
 * @returns Nothing.
 */
export async function registerOutboxConsumer(
  client: DatabaseClient,
  name: string,
  kinds: readonly string[],
): Promise<void> {
  await client.db.execute(
    sql`select register_outbox_consumer(${name}, ${sql.raw('ARRAY[')}${sql.join(
      kinds.map((kind) => sql`${kind}`),
      sql`, `,
    )}${sql.raw(']::text[]')})`,
  );
}

/**
 * Stops new deliveries for every consumer not in the list (one the worker no longer has).
 * Their pending deliveries stay as they are.
 *
 * @param client - The database client.
 * @param kept - The consumers the worker runs.
 * @returns How many were retired.
 */
export async function disableOutboxConsumersExcept(
  client: DatabaseClient,
  kept: readonly string[],
): Promise<number> {
  const [row] = await client.db.execute<{ retired: number }>(
    sql`select retire_outbox_consumers(${sql.raw('ARRAY[')}${sql.join(
      kept.map((name) => sql`${name}`),
      sql`, `,
    )}${sql.raw(']::text[]')}) as retired`,
  );
  return row?.retired ?? 0;
}

/**
 * Claims a consumer's due deliveries: each is the claimer's for the lease, then due again if
 * not finished (a worker that died). Two workers never claim the same one.
 *
 * @param client - The database client.
 * @param consumer - The consumer's name.
 * @param maxCount - At most this many (1–500).
 * @param leaseSeconds - How long a claim holds.
 * @returns The deliveries, oldest first.
 * @see recordOutboxDeliveryResult - after handling each.
 */
export async function reserveOutboxDeliveries(
  client: DatabaseClient,
  consumer: string,
  maxCount: number,
  leaseSeconds = 300,
): Promise<OutboxDelivery[]> {
  const rows = await client.db.execute<{
    delivery_id: string;
    event_id: string;
    store_id: string;
    kind: string;
    payload: Record<string, unknown>;
    attempts: number;
    created_at: string | Date;
  }>(
    sql`select * from claim_outbox_deliveries(${consumer}, ${maxCount}, make_interval(secs => ${leaseSeconds}))`,
  );
  return rows.map((row) => ({
    deliveryId: Number(row.delivery_id),
    eventId: Number(row.event_id),
    storeId: row.store_id,
    kind: row.kind,
    payload: row.payload,
    attempts: row.attempts,
    createdAt: new Date(row.created_at),
  }));
}

/**
 * Finishes a claimed delivery: delivered when there is no failure, tried again at `retryAt`
 * after a failure, or failed for good when there is no retry time.
 *
 * @param client - The database client.
 * @param deliveryId - The delivery.
 * @param failure - Why it failed (a code or short reason, no personal data), or `null`.
 * @param retryAt - When to try again; `null` with a failure gives up.
 * @returns Nothing.
 */
export async function recordOutboxDeliveryResult(
  client: DatabaseClient,
  deliveryId: number,
  failure: string | null,
  retryAt: Date | null = null,
): Promise<void> {
  await client.db.execute(
    sql`select finish_outbox_delivery(${deliveryId}::bigint, ${failure}, ${retryAt?.toISOString() ?? null}::timestamptz)`,
  );
}

/**
 * Lists a consumer's latest deliveries (at most 500), newest first.
 *
 * @param client - The database client.
 * @param consumer - The consumer's name.
 * @returns Their states.
 */
export async function listOutboxDeliveries(
  client: DatabaseClient,
  consumer: string,
): Promise<OutboxDeliveryState[]> {
  const rows = await client.db.execute<{
    delivery_id: string;
    event_id: string;
    status: OutboxDeliveryState['status'];
    attempts: number;
    next_at: string | Date;
    last_error: string | null;
  }>(sql`select * from list_outbox_deliveries(${consumer})`);
  return rows.map((row) => ({
    deliveryId: Number(row.delivery_id),
    eventId: Number(row.event_id),
    status: row.status,
    attempts: row.attempts,
    nextAt: new Date(row.next_at),
    lastError: row.last_error,
  }));
}

/**
 * Deletes settled events (all their deliveries delivered or failed) older than some days.
 *
 * @param client - The database client.
 * @param days - Age in days.
 * @returns How many events were deleted.
 */
export async function deleteSettledOutboxEvents(
  client: DatabaseClient,
  days: number,
): Promise<number> {
  const [row] = await client.db.execute<{ pruned: number }>(
    sql`select prune_outbox_events(make_interval(days => ${days})) as pruned`,
  );
  return row?.pruned ?? 0;
}
