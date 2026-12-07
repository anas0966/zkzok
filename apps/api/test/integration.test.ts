import { closeDatabaseClient, createDatabaseClient, checkDatabaseConnection } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';
import { checkValkeyConnection, closeValkeyClient, createValkeyClient } from '../src/valkey.ts';

describe('API with the real services (pnpm dev:up)', () => {
  it('is ready when PostgreSQL and Valkey answer', async () => {
    const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
    const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'api-test' });
    const valkey = createValkeyClient(config.REDIS_URL);
    const app = buildServer({
      config,
      probes: {
        postgres: () => checkDatabaseConnection(database),
        valkey: () => checkValkeyConnection(valkey),
      },
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.json()).toMatchObject({ status: 'ready' });
    await app.close();
    await closeDatabaseClient(database);
    await closeValkeyClient(valkey);
  });
});
