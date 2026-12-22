// The outbox against the real test database (docs/tasks/P4-02-events-notifications.md,
// ADR-0028): an event is written in the service's own transaction, with a delivery for each
// consumer that wants its kind; only the owner's functions reach the tables; a failed
// delivery comes back later, a permanent failure stops; two workers never take the same one.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
  reserveOutboxDeliveries,
  recordOutboxDeliveryResult,
  listOutboxDeliveries,
  PermanentDeliveryError,
  recordOutboxEvent,
  registerOutboxConsumer,
  runOutboxConsumerPass,
  startOutboxDispatcher,
  type OutboxConsumer,
} from '../src/modules/events/index.ts';
import { client, createCatalogStore } from './store-harness.ts';

/**
 * Registers a consumer with a name of its own, so test files never share one.
 *
 * @param kinds - The kinds it wants.
 * @returns Its name.
 */
async function registerTestConsumer(kinds: readonly string[]): Promise<string> {
  const name = `test-${randomUUID().slice(0, 8)}`;
  await registerOutboxConsumer(client, name, kinds);
  return name;
}

/**
 * Records one event in a store's own transaction.
 *
 * @param owner - The person acting.
 * @param storeId - The store.
 * @param kind - The event's kind.
 * @returns The event's id.
 */
function recordTestEvent(owner: string, storeId: string, kind: string): Promise<number> {
  return runInTenantContext(client, { userId: owner, storeId }, (tx) =>
    recordOutboxEvent(tx, storeId, { kind, payload: { orderId: 'o-1' } }),
  );
}

describe('the event outbox', () => {
  it('gives each consumer that wants the kind one delivery, in the same transaction', async () => {
    const { owner, storeId } = await createCatalogStore();
    const orders = await registerTestConsumer(['test.orderCreated']);
    const other = await registerTestConsumer(['test.somethingElse']);
    const eventId = await recordTestEvent(owner, storeId, 'test.orderCreated');
    const [delivery] = await reserveOutboxDeliveries(client, orders, 10);
    expect(delivery).toMatchObject({
      eventId,
      storeId,
      kind: 'test.orderCreated',
      payload: { orderId: 'o-1' },
      attempts: 1,
    });
    expect(await reserveOutboxDeliveries(client, other, 10)).toEqual([]);
    // Rolled back with the service's own work.
    await expect(
      runInTenantContext(client, { userId: owner, storeId }, async (tx) => {
        await recordOutboxEvent(tx, storeId, { kind: 'test.orderCreated', payload: {} });
        throw new Error('the service failed');
      }),
    ).rejects.toThrow('the service failed');
    expect(await reserveOutboxDeliveries(client, orders, 10)).toEqual([]);
  });

  it('refuses an event for another store than the transaction’s, or a malformed one', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    await expect(
      runInTenantContext(client, { userId: owner, storeId }, (tx) =>
        recordOutboxEvent(tx, other.storeId, { kind: 'test.orderCreated', payload: {} }),
      ),
    ).rejects.toThrow();
    await expect(
      runInTenantContext(client, { userId: owner, storeId }, (tx) =>
        recordOutboxEvent(tx, storeId, { kind: 'Not a kind', payload: {} }),
      ),
    ).rejects.toThrow();
    await expect(
      runInTenantContext(client, { userId: owner, storeId }, (tx) =>
        recordOutboxEvent(tx, storeId, { kind: 'test.big', payload: { text: 'x'.repeat(9000) } }),
      ),
    ).rejects.toThrow();
  });

  it('keeps the tables away from the app’s role', async () => {
    const { owner, storeId } = await createCatalogStore();
    await recordTestEvent(owner, storeId, 'test.orderCreated');
    for (const table of ['outbox_events', 'outbox_deliveries', 'outbox_consumers']) {
      const rows = await runInTenantContext(client, { userId: owner, storeId }, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table}`)),
      );
      expect(rows[0], table).toEqual({ n: 0 });
    }
  });

  it('brings a failed delivery back later, and stops a permanent failure', async () => {
    const { owner, storeId } = await createCatalogStore();
    const name = await registerTestConsumer(['test.orderCreated']);
    await recordTestEvent(owner, storeId, 'test.orderCreated');
    await recordTestEvent(owner, storeId, 'test.orderCreated');
    const handled: number[] = [];
    const consumer: OutboxConsumer = {
      name,
      kinds: ['test.orderCreated'],
      handle: (delivery) => {
        handled.push(delivery.eventId);
        if (handled.length === 1) return Promise.reject(new Error('smtp down'));
        return Promise.reject(new PermanentDeliveryError('invalid address'));
      },
    };
    expect(await runOutboxConsumerPass(client, consumer)).toEqual({
      delivered: 0,
      retried: 1,
      failed: 1,
    });
    // The retried one waits for its time; nothing is due now.
    expect(await reserveOutboxDeliveries(client, name, 10)).toEqual([]);
    const states = await listOutboxDeliveries(client, name);
    expect(
      states
        .map((state) => ({
          status: state.status,
          lastError: state.lastError,
          later: state.nextAt > new Date(),
        }))
        .sort((a, b) => a.status.localeCompare(b.status)),
    ).toEqual([
      { status: 'failed', lastError: 'invalid address', later: expect.any(Boolean) as boolean },
      { status: 'pending', lastError: 'smtp down', later: true },
    ]);
  });

  it('never gives two workers the same delivery', async () => {
    const { owner, storeId } = await createCatalogStore();
    const name = await registerTestConsumer(['test.orderCreated']);
    for (let index = 0; index < 6; index += 1)
      await recordTestEvent(owner, storeId, 'test.orderCreated');
    const [first, second] = await Promise.all([
      reserveOutboxDeliveries(client, name, 3),
      reserveOutboxDeliveries(client, name, 3),
    ]);
    const ids = [...first, ...second].map((delivery) => delivery.deliveryId);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    for (const delivery of first)
      await recordOutboxDeliveryResult(client, delivery.deliveryId, null);
    expect(await reserveOutboxDeliveries(client, name, 10)).toEqual([]);
  });

  it('delivers soon after the event, through the dispatcher', async () => {
    const { owner, storeId } = await createCatalogStore();
    const name = await registerTestConsumer(['test.orderCreated']);
    const handle = vi.fn(() => Promise.resolve());
    const dispatcher = await startOutboxDispatcher(client, [
      { name, kinds: ['test.orderCreated'], handle },
    ]);
    try {
      const eventId = await recordTestEvent(owner, storeId, 'test.orderCreated');
      await vi.waitFor(
        () => {
          expect(handle).toHaveBeenCalledWith(expect.objectContaining({ eventId, storeId }));
        },
        { timeout: 5000 },
      );
    } finally {
      await dispatcher.stop();
    }
    expect(handle).toHaveBeenCalledTimes(1);
  });
});
