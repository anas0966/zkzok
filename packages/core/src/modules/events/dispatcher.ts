/**
 * The event dispatcher (P4-02a, ADR-0028): in the worker, a pass for each consumer on each
 * new event and every few seconds; each claimed delivery is handled, then delivered, retried
 * later, or failed for good.
 * @module events
 */
import { startNotifiedPasses, type DatabaseClient, type NotifiedPasses } from '@zkzok/db';
import { calculateOutboxRetryAt } from './rules.ts';
import {
  OUTBOX_EVENT_CHANNEL,
  reserveOutboxDeliveries,
  recordOutboxDeliveryResult,
  deleteSettledOutboxEvents,
  registerOutboxConsumer,
  type OutboxDelivery,
} from './service.ts';

/** A failure that no retry can fix (an address that cannot exist): the delivery stops. */
export class PermanentDeliveryError extends Error {
  /**
   * Records why a delivery can never succeed.
   *
   * @param reason - A code or short reason, no personal data.
   */
  constructor(reason: string) {
    super(reason);
    this.name = 'PermanentDeliveryError';
  }
}

/** A part of the worker that handles events. */
export interface OutboxConsumer {
  /** Stable name, e.g. `order-emails`: its deliveries are kept under it. */
  readonly name: string;
  /** The kinds it handles. */
  readonly kinds: readonly string[];
  /**
   * Handles one delivery; must be safe to run twice for the same event (a worker can die
   * after handling and before finishing).
   *
   * @param delivery - The event and its attempt.
   * @returns Resolves when handled.
   * @throws PermanentDeliveryError to give up; any other error retries later.
   */
  handle(delivery: OutboxDelivery): Promise<void>;
}

/** What one pass of a consumer did. */
export interface OutboxPassResult {
  readonly delivered: number;
  readonly retried: number;
  readonly failed: number;
}

/** Deliveries a consumer claims per pass. */
const PASS_SIZE = 50;

/**
 * Reads a failure's message for the delivery's record: its message only, cut short.
 *
 * @param error - What the handler threw.
 * @returns The message.
 */
function readFailureMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500) || 'failed';
}

/**
 * Runs one pass of a consumer: claims its due deliveries and handles them one by one.
 *
 * @param client - The database client.
 * @param consumer - The consumer.
 * @param now - The clock (tests pass their own).
 * @returns How many were delivered, retried and failed.
 * @see startOutboxDispatcher - runs passes.
 */
export async function runOutboxConsumerPass(
  client: DatabaseClient,
  consumer: OutboxConsumer,
  now: () => Date = () => new Date(),
): Promise<OutboxPassResult> {
  const deliveries = await reserveOutboxDeliveries(client, consumer.name, PASS_SIZE);
  let delivered = 0;
  let retried = 0;
  let failed = 0;
  for (const delivery of deliveries) {
    try {
      await consumer.handle(delivery);
      await recordOutboxDeliveryResult(client, delivery.deliveryId, null);
      delivered += 1;
    } catch (error) {
      const retryAt =
        error instanceof PermanentDeliveryError
          ? null
          : calculateOutboxRetryAt(delivery.attempts, delivery.createdAt, now());
      await recordOutboxDeliveryResult(
        client,
        delivery.deliveryId,
        readFailureMessage(error),
        retryAt,
      );
      if (retryAt) retried += 1;
      else failed += 1;
    }
  }
  return { delivered, retried, failed };
}

/** Seconds between passes without a notification: retries come due on their own. */
const SWEEP_SECONDS = 10;

/** Days a settled event is kept. */
const KEEP_DAYS = 7;

/**
 * Registers the consumers and starts dispatching: a pass for every consumer on each new event
 * and every 10 seconds, then prunes settled events older than 7 days.
 *
 * @param client - The database client.
 * @param consumers - The worker's consumers.
 * @param log - Where failures go (the worker's logger).
 * @returns The dispatcher, to stop on shutdown.
 * @see disableOutboxConsumersExcept - for consumers the worker no longer has.
 */
export async function startOutboxDispatcher(
  client: DatabaseClient,
  consumers: readonly OutboxConsumer[],
  log: (message: string) => void = console.error,
): Promise<NotifiedPasses> {
  for (const consumer of consumers)
    await registerOutboxConsumer(client, consumer.name, consumer.kinds);
  return startNotifiedPasses(client, {
    channel: OUTBOX_EVENT_CHANNEL,
    sweepSeconds: SWEEP_SECONDS,
    runPass: async () => {
      for (const consumer of consumers) {
        // Until a pass leaves nothing due, so a burst does not wait for the next sweep.
        let result = await runOutboxConsumerPass(client, consumer);
        while (result.delivered + result.retried + result.failed === PASS_SIZE)
          result = await runOutboxConsumerPass(client, consumer);
      }
      await deleteSettledOutboxEvents(client, KEEP_DAYS);
    },
    log: (error) => {
      log(`event dispatcher: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
}
