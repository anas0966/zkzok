/**
 * API entry point: `pnpm --filter @zkzok/api dev` (watch) or `start`.
 * @module api
 */
import { checkDatabaseConnection, closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { readApiConfig } from './config.ts';
import { buildServer } from './server.ts';
import { checkValkeyConnection, closeValkeyClient, createValkeyClient } from './valkey.ts';

/**
 * Starts the API: reads the configuration, opens the database and Valkey clients, listens,
 * and on SIGTERM/SIGINT stops accepting requests, finishes running ones and closes clients.
 *
 * @param environment - Usually `process.env`.
 * @returns Resolves once listening.
 * @throws ConfigError when the configuration is invalid.
 * @see buildServer - the server.
 */
export async function startApiServer(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const config = readApiConfig(environment);
  const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'api' });
  const valkey = createValkeyClient(config.REDIS_URL);
  const app = buildServer({
    config,
    probes: {
      postgres: () => checkDatabaseConnection(database),
      valkey: () => checkValkeyConnection(valkey),
    },
  });
  const stop = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await Promise.allSettled([closeDatabaseClient(database), closeValkeyClient(valkey)]);
  };
  process.once('SIGTERM', (signal) => void stop(signal));
  process.once('SIGINT', (signal) => void stop(signal));
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

if (import.meta.main) await startApiServer(process.env);
