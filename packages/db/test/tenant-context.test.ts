import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInPublicStoreContext,
  runInTenantContext,
  runInTransaction,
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

  it('sets a secret hash, and refuses one that is not SHA-256 hex', async () => {
    const hash = 'a'.repeat(64);
    const [row] = await runInTenantContext(client, { secretHash: hash }, (tx) =>
      tx.execute<{ secret: string }>(
        sql`select current_setting('app.secret_hash', true) as secret`,
      ),
    );
    expect(row?.secret).toBe(hash);
    await expect(
      runInTenantContext(client, { secretHash: "' or 1=1" }, () => Promise.resolve()),
    ).rejects.toThrow(/secretHash/);
  });
});

describe('runInPublicStoreContext (P3-03)', () => {
  const STORE = '0193a000-0000-7000-8000-0000000000c1';
  const readPublic = sql`select current_setting('app.public_store_id', true) as public_store, current_setting('app.store_id', true) as store, current_setting('app.account_id', true) as account, current_setting('transaction_read_only') as read_only`;

  it('sets only the public store, in a read-only transaction, cleared afterwards', async () => {
    const [inside] = await runInPublicStoreContext(client, STORE, (tx) =>
      tx.execute<{ public_store: string; store: string; account: string; read_only: string }>(
        readPublic,
      ),
    );
    expect(inside).toEqual({ public_store: STORE, store: '', account: '', read_only: 'on' });
    const [after] = await client.db.execute<{ public_store: string | null }>(readPublic);
    expect(after?.public_store ?? '').toBe('');
  });

  it('refuses any write, even where a policy would allow it', async () => {
    await expect(
      runInPublicStoreContext(client, STORE, (tx) =>
        tx.execute(sql`create temporary table public_write_probe (id int)`),
      ),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
  });

  it('rejects a store id that is not a UUID before touching the database', async () => {
    await expect(
      runInPublicStoreContext(client, "x' or '1'='1", () => Promise.resolve()),
    ).rejects.toThrow(/storeId/);
  });
});

describe('runInTransaction', () => {
  it('runs every service in one transaction, each with its own tenant', async () => {
    /** The current transaction id and account setting. */
    const readTransaction = sql`select txid_current()::text as id, current_setting('app.account_id', true) as account`;
    const seen = await runInTransaction(client, async (inner) => [
      ...(await runInTenantContext(inner, { accountId: ACCOUNT_A }, (tx) =>
        tx.execute<{ id: string; account: string }>(readTransaction),
      )),
      ...(await runInTenantContext(inner, { accountId: ACCOUNT_B }, (tx) =>
        tx.execute<{ id: string; account: string }>(readTransaction),
      )),
    ]);
    expect(seen.map((row) => row.account)).toEqual([ACCOUNT_A, ACCOUNT_B]);
    expect(seen[0]?.id).toBe(seen[1]?.id);
    await expect(
      runInTransaction(client, () => Promise.reject(new Error('second failed'))),
    ).rejects.toThrow('second failed');
  });
});
