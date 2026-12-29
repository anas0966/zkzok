/**
 * Public entry of the permissions module (P1-05). The catalog also has its own
 * dependency-free entry for the browser: `@zkzok/core/permissions/catalog`.
 * @module permissions
 */
export * from './catalog.ts';
export { roles, storeRoleAssignments } from './schema.ts';
export {
  AccessError,
  applyContactLimit,
  assignStoreRole,
  countStoreStaff,
  checkRoleGrantable,
  isCustomerContactHidden,
  maskCustomerContact,
  createAccessEvaluator,
  createRole,
  deleteRole,
  filterVisibleStoreIds,
  findTemplateRoleId,
  listAccountRoleAssignments,
  listAccountRoles,
  listAccountRolesById,
  removeMemberStoreRoles,
  replaceMemberStoreRoles,
  resolveAccountAccess,
  resolveStoreAccess,
  resolveStoreAreaReach,
  resolveStoreAreaScope,
  updateRole,
  type AccountRoleAssignment,
  type GrantableRole,
  type MemberStoreRoles,
  type StoreRole,
  type AccessErrorCode,
  type AccessEvaluator,
  type EffectiveAccess,
  type Role,
  type RoleInput,
  type RoleSummary,
  type StoreRoleAssignment,
  type StoreAreaRefusal,
  type StoreAreaReach,
  type StoreAreaScope,
} from './service.ts';
export {
  AccessLevelEnum,
  AreaPermissionType,
  PermissionAreaEnum,
  applyViewerContactLimit,
  isViewerContactHidden,
  RoleTemplateEnum,
  listAreaPermissions,
  registerPermissionGraphql,
} from './graphql.ts';
