/**
 * The permissions module's part of the admin GraphQL API (screen 85): an account's roles
 * with member counts, and creating, saving and deleting roles. Listing needs "settings:
 * view" on the account; changes need "settings: edit" and are checked again in the service,
 * including that nobody grants what they do not hold.
 * @module permissions
 */
import {
  builder,
  readAuditOrigin,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { runAudited, type AuditAction } from '../audit/index.ts';
import { AccountType } from '../accounts/index.ts';
import { StoreType } from '../stores/index.ts';
import {
  ACCESS_LEVELS,
  PERMISSION_AREAS,
  ROLE_TEMPLATE_KEYS,
  type AreaGrant,
  type PermissionArea,
  type PermissionSet,
  type RoleLimits,
} from './catalog.ts';
import {
  createRole,
  deleteRole,
  maskCustomerContact,
  listAccountRoles,
  updateRole,
  type Role,
  type RoleInput,
  type RoleSummary,
} from './service.ts';

/** The store areas a role or an app reaches (screen 85 rows, screen 25 rows). */
export const PermissionAreaEnum = builder.enumType('PermissionArea', { values: PERMISSION_AREAS });
/** How far a role or an app reaches into an area. */
export const AccessLevelEnum = builder.enumType('AccessLevel', { values: ACCESS_LEVELS });
/** The role templates as a GraphQL enum (the team module reuses it). */
export const RoleTemplateEnum = builder.enumType('RoleTemplate', { values: ROLE_TEMPLATE_KEYS });

/** One row of the matrix: an area with its level and export right (reused by team). */
export const AreaPermissionType = builder
  .objectRef<AreaGrant & { area: PermissionArea }>('AreaPermission')
  .implement({
    fields: (t) => ({
      area: t.field({ type: PermissionAreaEnum, resolve: (row) => row.area }),
      level: t.field({ type: AccessLevelEnum, resolve: (row) => row.level }),
      export: t.exposeBoolean('export'),
    }),
  });

const RoleLimitsType = builder.objectRef<RoleLimits>('RoleLimits').implement({
  fields: (t) => ({
    hideCustomerContact: t.exposeBoolean('hideCustomerContact'),
    refundApprovalThresholdUsd: t.exposeFloat('refundApprovalThresholdUsd', { nullable: true }),
  }),
});

/**
 * Whether the member asking sees a store's customers' phone and email masked: their role's
 * "hide customer contact" limit, never the owner (P4-11). Read from the request's access,
 * answered once per store. Masked when no access answer is found.
 *
 * @param context - The request.
 * @param storeId - The store.
 * @returns Whether to mask.
 */
export async function isViewerContactHidden(
  context: GraphqlContext,
  storeId: string,
): Promise<boolean> {
  const access = context.access ? await context.access.store(storeId) : null;
  if (!access) return true;
  return access.isOwner !== true && access.limits?.hideCustomerContact === true;
}

/**
 * Masks a customer's contact for the member asking when their role hides it: the admin's
 * order, return, customer and checkout fields resolve their phone and email through it, so
 * every query and action answers the same way.
 *
 * @param context - The request.
 * @param storeId - The store the record belongs to.
 * @param contact - The record, or its address.
 * @returns The same, masked when the limit applies.
 * @see isViewerContactHidden - when it applies.
 * @see maskCustomerContact - the mask.
 */
export async function applyViewerContactLimit<
  T extends { readonly email?: string | null; readonly phone?: string | null },
>(context: GraphqlContext, storeId: string, contact: T): Promise<T> {
  return (await isViewerContactHidden(context, storeId)) ? maskCustomerContact(contact) : contact;
}

/**
 * Lists a permission set as matrix rows, in the catalog's order.
 *
 * @param permissions - The set.
 * @returns One row per area.
 */
export function listAreaPermissions(
  permissions: PermissionSet,
): (AreaGrant & { area: PermissionArea })[] {
  return PERMISSION_AREAS.map((area) => ({ area, ...permissions[area] }));
}

const RoleType = builder.objectRef<Role & { memberCount?: number }>('Role').implement({
  description: 'A role in an account: a template (editable) or a custom role.',
  fields: (t) => ({
    id: t.exposeID('id'),
    accountId: t.exposeID('accountId'),
    name: t.exposeString('name'),
    template: t.field({ type: RoleTemplateEnum, nullable: true, resolve: (role) => role.template }),
    permissions: t.field({
      type: [AreaPermissionType],
      resolve: (role) => listAreaPermissions(role.permissions),
    }),
    limits: t.field({ type: RoleLimitsType, resolve: (role) => role.limits }),
    memberCount: t.int({ resolve: (role) => role.memberCount ?? 0 }),
    updatedAt: t.field({ type: 'DateTime', resolve: (role) => role.updatedAt }),
  }),
});

builder.objectField(AccountType, 'permissions', (t) =>
  t.field({
    type: [AreaPermissionType],
    description:
      'What the signed-in person may do across this account (the admin shows or hides actions).',
    resolve: async (account, _args, context) => {
      const access = await context.access?.account(account.id);
      return access ? listAreaPermissions(access.permissions) : [];
    },
  }),
);

builder.objectField(StoreType, 'permissions', (t) =>
  t.field({
    type: [AreaPermissionType],
    description:
      'What the signed-in person may do in this store (P2-04: the admin shows or hides edits).',
    resolve: async (store, _args, context) => {
      const access = await context.access?.store(store.id);
      return access ? listAreaPermissions(access.permissions) : [];
    },
  }),
);

const AccountRolesType = builder
  .objectRef<{ roles: RoleSummary[]; ownerCount: number }>('AccountRoles')
  .implement({
    fields: (t) => ({
      ownerCount: t.exposeInt('ownerCount'),
      roles: t.field({ type: [RoleType], resolve: (result) => result.roles }),
    }),
  });

const AreaPermissionInput = builder.inputType('AreaPermissionInput', {
  fields: (t) => ({
    area: t.field({ type: PermissionAreaEnum, required: true }),
    level: t.field({ type: AccessLevelEnum, required: true }),
    export: t.boolean({ required: true }),
  }),
});

const RoleLimitsInput = builder.inputType('RoleLimitsInput', {
  fields: (t) => ({
    hideCustomerContact: t.boolean({ required: true }),
    refundApprovalThresholdUsd: t.float({ required: false }),
  }),
});

const RoleInputType = builder.inputType('RoleInput', {
  fields: (t) => ({
    name: t.string({ required: true }),
    permissions: t.field({ type: [AreaPermissionInput], required: true }),
    limits: t.field({ type: RoleLimitsInput, required: true }),
  }),
});

/**
 * Converts the GraphQL role input (a list of rows) to the service's (an object by area).
 *
 * @param input - Name, rows and limits.
 * @returns The service input.
 */
function convertRoleInput(input: {
  name: string;
  permissions: readonly { area: PermissionArea; level: AreaGrant['level']; export: boolean }[];
  limits: { hideCustomerContact: boolean; refundApprovalThresholdUsd?: number | null | undefined };
}): RoleInput {
  return {
    name: input.name,
    permissions: Object.fromEntries(
      input.permissions.map((row) => [row.area, { level: row.level, export: row.export }]),
    ),
    limits: {
      hideCustomerContact: input.limits.hideCustomerContact,
      refundApprovalThresholdUsd: input.limits.refundApprovalThresholdUsd ?? null,
    },
  };
}

builder.queryField('accountRoles', (t) =>
  t.field({
    type: AccountRolesType,
    description: 'Screen 85: the account’s roles (templates seeded on first use) and owner count.',
    args: { accountId: t.arg.id({ required: true }) },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'view' },
    }),
    resolve: (_root, { accountId }, context) => {
      const { viewer, database } = requireViewer(context);
      return listAccountRoles(database, viewer.userId, accountId).catch(rethrowAsGraphqlError);
    },
  }),
);

/**
 * Describes a role change for the audit log (account-wide: roles apply to every store).
 *
 * @param action - Created, updated or deleted.
 * @param role - The role.
 * @returns The event.
 */
function describeRoleEvent(action: AuditAction, role: Role) {
  return {
    accountId: role.accountId,
    action,
    details: { roleName: role.name, roleTemplate: role.template },
  };
}

builder.mutationFields((t) => ({
  createRole: t.field({
    type: RoleType,
    description: 'A custom role ("New role", "Duplicate").',
    args: {
      accountId: t.arg.id({ required: true }),
      input: t.arg({ type: RoleInputType, required: true }),
    },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'edit' },
    }),
    resolve: (_root, { accountId, input }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => createRole(client, signedIn.viewer.userId, accountId, convertRoleInput(input)),
        (role) => describeRoleEvent('role.created', role),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  updateRole: t.field({
    type: RoleType,
    description: '"Save role": applies to everyone holding it from their next request.',
    args: {
      roleId: t.arg.id({ required: true }),
      input: t.arg({ type: RoleInputType, required: true }),
    },
    // The role's account is found by the service, which checks settings: edit there.
    authScopes: { signedIn: true },
    resolve: (_root, { roleId, input }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => updateRole(client, signedIn.viewer.userId, roleId, convertRoleInput(input)),
        (role) => describeRoleEvent('role.updated', role),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  deleteRole: t.field({
    type: 'Boolean',
    description: 'Deletes a custom role nobody holds.',
    args: { roleId: t.arg.id({ required: true }) },
    // The role's account is found by the service, which checks settings: edit there.
    authScopes: { signedIn: true },
    resolve: async (_root, { roleId }, context) => {
      const signedIn = requireViewer(context);
      await runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => deleteRole(client, signedIn.viewer.userId, roleId),
        (role) => describeRoleEvent('role.deleted', role),
      ).catch(rethrowAsGraphqlError);
      return true;
    },
  }),
}));

/**
 * Marks the permissions module's GraphQL types as registered (importing this file adds them).
 *
 * @returns The root fields it adds.
 */
export function registerPermissionGraphql(): readonly string[] {
  return ['accountRoles', 'createRole', 'updateRole', 'deleteRole'];
}
