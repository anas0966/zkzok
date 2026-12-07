import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDatabaseClient,
  createDatabaseClient,
  checkDatabaseConnection,
  readDatabaseConfig,
  runMigrations,
  type DatabaseClient,
} from '../src/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const MIGRATIONS = join(import.meta.dirname, 'fixtures', 'migrations');

describe('database client on zkzok_test', () => {
  let app: DatabaseClient;
  let owner: DatabaseClient;

  beforeAll(async () => {
    app = createDatabaseClient(config.DATABASE_URL, { applicationName: 'db-test' });
    owner = createDatabaseClient(config.DATABASE_OWNER_URL, { applicationName: 'db-test-owner' });
    await owner.db.execute(
      sql`DROP TABLE IF EXISTS migration_probe; DROP SCHEMA IF EXISTS probe_journal CASCADE`,
    );
  });

  afterAll(async () => {
    await owner.db.execute(
      sql`DROP TABLE IF EXISTS migration_probe; DROP SCHEMA IF EXISTS probe_journal CASCADE`,
    );
    await closeDatabaseClient(app);
    await closeDatabaseClient(owner);
  });

  it('connects as the app role, which is not a superuser and cannot bypass row-level security', async () => {
    await checkDatabaseConnection(app);
    const [role] = await app.db.execute<{ user: string; super: boolean; bypass: boolean }>(
      sql`SELECT current_user AS user, rolsuper AS super, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role).toEqual({ user: 'zkzok_app', super: false, bypass: false });
  });

  it('runs migrations as the owner; the app role can use the table but not create one', async () => {
    await runMigrations(config.DATABASE_OWNER_URL, MIGRATIONS, 'probe_journal');
    await app.db.execute(sql`INSERT INTO migration_probe (label) VALUES ('ok')`);
    const rows = await app.db.execute<{ label: string }>(sql`SELECT label FROM migration_probe`);
    expect(rows.map((r) => r.label)).toEqual(['ok']);
    // 42501 = insufficient_privilege (Drizzle wraps the PostgreSQL error as `cause`).
    await expect(app.db.execute(sql`CREATE TABLE app_cannot (id int)`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    // Running again applies nothing new.
    await runMigrations(config.DATABASE_OWNER_URL, MIGRATIONS, 'probe_journal');
  });

  it('fails a ping to an unreachable server instead of hanging', async () => {
    const unreachable = createDatabaseClient('postgres://zkzok_app:x@127.0.0.1:1/zkzok', {
      connectTimeoutSeconds: 1,
    });
    await expect(checkDatabaseConnection(unreachable)).rejects.toThrow();
    await closeDatabaseClient(unreachable);
  });

  it('rejects a configuration without the database URLs', () => {
    expect(() => readDatabaseConfig({})).toThrow(
      /DATABASE_OWNER_URL[\s\S]*DATABASE_URL|DATABASE_URL/,
    );
  });
});
