/**
 * Test-only entry of @zkzok/db: tenant isolation helpers.
 * @module db
 */
export {
  assertTenantIsolation,
  findUnprotectedTables,
  type IsolationProbe,
  type UnprotectedTable,
} from './isolation.ts';
