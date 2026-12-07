/**
 * Test-only entry of @zkzok/db: tenant isolation helpers and the test migrator.
 * @module db
 */
export {
  assertTenantIsolation,
  findUnprotectedTables,
  type IsolationProbe,
  type UnprotectedTable,
} from './isolation.ts';
export { migrateDatabaseForTests, type TestDatabaseTarget } from './migrate.ts';
