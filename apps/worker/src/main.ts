/**
 * Worker entry point (P2-09, ADR-0019): `pnpm --filter @zkzok/worker dev` or `start`. Runs
 * the background workflows on the Temporal task queue until SIGTERM/SIGINT, then finishes
 * the activities in progress and closes its clients.
 * @module worker
 */
import { loadConfig } from '@zkzok/config';
import { readTemporalConfig } from '@zkzok/core/jobs';
import { createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import { createJobWorker } from '@zkzok/core/worker';
import { POSTGRES_URL, closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { z } from 'zod';

/**
 * Starts the worker: reads the configuration, opens the database, connects to Temporal and
 * runs until a stop signal.
 *
 * @param environment - Usually `process.env`.
 * @returns Resolves once the worker has stopped and its clients are closed.
 * @throws ConfigError when the configuration is invalid.
 * @see createJobWorker - the worker.
 */
export async function startJobWorker(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const { DATABASE_URL } = loadConfig(z.object({ DATABASE_URL: POSTGRES_URL }), environment);
  const database = createDatabaseClient(DATABASE_URL, { applicationName: 'worker' });
  const storage = createS3MediaStorage(readMediaConfig(environment).storage);
  const { worker, connection } = await createJobWorker(readTemporalConfig(environment), {
    database,
    storage,
  });
  const stop = (): void => {
    worker.shutdown();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await worker.run();
  } finally {
    await Promise.allSettled([connection.close(), closeDatabaseClient(database)]);
  }
}

if (import.meta.main) await startJobWorker(process.env);
