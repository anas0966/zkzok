/**
 * Worker entry point (P2-09, ADR-0019): `pnpm --filter @zkzok/worker dev` or `start`. Runs
 * the background workflows on the Temporal task queue until SIGTERM/SIGINT, then finishes
 * the activities in progress and closes its clients.
 * @module worker
 */
import { loadConfig } from '@zkzok/config';
import { readTemporalConfig } from '@zkzok/core/jobs';
import { createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import { readDomainsConfig, startDomainChecker } from '@zkzok/core/domains';
import {
  disableOutboxConsumersExcept,
  startOutboxDispatcher,
  type OutboxConsumer,
} from '@zkzok/core/events';
import { startStorefrontCachePublisher } from '@zkzok/core/online-store';
import { startOrderExpiryChecker } from '@zkzok/core/orders';
import { createJobWorker } from '@zkzok/core/worker';
import { POSTGRES_URL, closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { z } from 'zod';

/**
 * Starts the worker: reads the configuration, opens the database, connects to Temporal, starts
 * the storefront cache publisher (P3-07), the domain checks (P3-08a), the event dispatcher
 * (P4-02a) and the cancellation of orders whose time ran out (P4-06), and runs until a stop
 * signal.
 *
 * @param environment - Usually `process.env`.
 * @returns Resolves once the worker has stopped and its clients are closed.
 * @throws ConfigError when the configuration is invalid.
 * @see createJobWorker - the worker.
 * @see startStorefrontCachePublisher - the page-cache versions and hosts.
 * @see startDomainChecker - the pending domains.
 * @see startOutboxDispatcher - the events' consumers.
 * @see startOrderExpiryChecker - the orders whose time ran out.
 */
export async function startJobWorker(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const config = loadConfig(
    z.object({
      DATABASE_URL: POSTGRES_URL,
      STOREFRONT_ORIGIN: z.url().optional(),
      STOREFRONT_CACHE_TOKEN: z.string().min(32).optional(),
    }),
    environment,
  );
  const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'worker' });
  const domains = readDomainsConfig(environment);
  const storage = createS3MediaStorage(readMediaConfig(environment).storage);
  const { worker, connection } = await createJobWorker(readTemporalConfig(environment), {
    database,
    storage,
  });
  // New page-cache versions for the stores that changed (P3-07, ADR-0025).
  const publisher =
    config.STOREFRONT_ORIGIN && config.STOREFRONT_CACHE_TOKEN
      ? await startStorefrontCachePublisher(database, {
          origin: config.STOREFRONT_ORIGIN,
          token: config.STOREFRONT_CACHE_TOKEN,
          buildFreeHost: domains.buildFreeHost,
        })
      : null;
  if (!publisher)
    console.warn(
      'STOREFRONT_ORIGIN or STOREFRONT_CACHE_TOKEN is not set: store pages are not refreshed when they change.',
    );
  // Pending domains are checked every few minutes (P3-08a, ADR-0026).
  const stopDomainChecks = startDomainChecker({ database, ...domains });
  // Orders never confirmed or paid in time are cancelled every minute (P4-06).
  const stopOrderExpiry = startOrderExpiryChecker(database, (message) => {
    console.error(message);
  });
  // The events' consumers (P4-02a, ADR-0028); the order and notification ones join in P4-05/09.
  const consumers: OutboxConsumer[] = [];
  await disableOutboxConsumersExcept(
    database,
    consumers.map((consumer) => consumer.name),
  );
  const dispatcher = await startOutboxDispatcher(database, consumers);
  const stop = (): void => {
    worker.shutdown();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await worker.run();
  } finally {
    await publisher?.stop();
    await dispatcher.stop();
    await stopDomainChecks();
    await stopOrderExpiry();
    await Promise.allSettled([connection.close(), closeDatabaseClient(database)]);
  }
}

if (import.meta.main) await startJobWorker(process.env);
