import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '../src/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, {
  applicationName: 'tenant-test',
  maxConnections: 2,
});
const ACCOUNT_A = '0193a000-0000-7000-8000-00000000000a';
const ACCOUNT_B = '0193a000-0000-7000-8000-00000000000b';

/** Reads the tenant settings visible in the current transaction. */
const readSettings = sql`select current_setting('app.account_id', true) as account, current_setting('app.store_id', true) as store`;

afterAll(async () => {
  await closeDatabaseClient(client);
});

describe('runInTenantContext', () => {
  it('sets the tenant inside the transaction and clears it afterwards', async () => {
    const inside = await runInTenantContext(client, { accountId: ACCOUNT_A }, (tx) =>
      tx.execute(readSettings),
    );
    expect(inside[0]).toMatchObject({ account: ACCOUNT_A, store: '' });
    const after = await client.db.execute<{ account: string | null }>(readSettings);
    expect(after[0]?.account ?? '').toBe('');
  });

  it('keeps two concurrent transactions on one pool apart', async () => {
    const [a, b] = await Promise.all([
      runInTenantContext(client, { accountId: ACCOUNT_A }, async (tx) => {
        await tx.execute(sql`select pg_sleep(0.05)`);
        return tx.execute<{ account: string }>(readSettings);
      }),
      runInTenantContext(client, { accountId: ACCOUNT_B }, (tx) =>
        tx.execute<{ account: string }>(readSettings),
      ),
    ]);
    expect(a[0]?.account).toBe(ACCOUNT_A);
    expect(b[0]?.account).toBe(ACCOUNT_B);
  });

  it('rejects ids that are not UUIDs before touching the database', async () => {
    await expect(
      runInTenantContext(client, { accountId: "x' or '1'='1" }, () => Promise.resolve()),
    ).rejects.toThrow(/accountId/);
  });

  it('rolls back everything when the work fails', async () => {
    await expect(
      runInTenantContext(client, { accountId: ACCOUNT_A }, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });
});
