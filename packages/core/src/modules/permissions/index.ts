/**
 * Public entry of the permissions module (P1-05). The catalog also has its own
 * dependency-free entry for the browser: `@zkzok/core/permissions/catalog`.
 * @module permissions
 */
export * from './catalog.ts';
export { roles, storeRoleAssignments } from './schema.ts';
export {
  AccessError,
  assignStoreRole,
  createAccessEvaluator,
  createRole,
  deleteRole,
  filterVisibleStoreIds,
  listAccountRoles,
  resolveAccountAccess,
  resolveStoreAccess,
  updateRole,
  type AccessErrorCode,
  type AccessEvaluator,
  type EffectiveAccess,
  type Role,
  type RoleInput,
  type RoleSummary,
  type StoreRoleAssignment,
} from './service.ts';
export { registerPermissionGraphql } from './graphql.ts';
