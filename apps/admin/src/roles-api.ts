/**
 * GraphQL operations of the roles editor (screen 85), typed for the admin.
 * @module admin
 */
import type { AccessLevel, PermissionArea, RoleTemplate } from '@zkzok/core/permissions/catalog';
import { requestGraphql } from './graphql-client.ts';

/** An account the person belongs to. */
export interface AccountRef {
  readonly id: string;
  readonly name: string;
  /** Whether the person owns it (archiving, new stores, ownership transfer). */
  readonly isOwner: boolean;
  /** True while their invitation's two-factor condition is unmet (P1-06). */
  readonly twoFactorSetupRequired: boolean;
  /** What they may do across the account (actions are shown or hidden by it). */
  readonly permissions: readonly AreaPermission[];
}

/** One row of the matrix. */
export interface AreaPermission {
  readonly area: PermissionArea;
  readonly level: AccessLevel;
  readonly export: boolean;
}

/** Extra limits of a role. */
interface RoleLimitsValue {
  readonly hideCustomerContact: boolean;
  readonly refundApprovalThresholdUsd: number | null;
}

/** A role as the editor reads it. */
export interface AccountRole {
  readonly id: string;
  readonly name: string;
  readonly template: RoleTemplate | null;
  readonly permissions: readonly AreaPermission[];
  readonly limits: RoleLimitsValue;
  readonly memberCount: number;
}

/** What "Save role" sends. */
export interface RoleDraft {
  readonly name: string;
  readonly permissions: readonly AreaPermission[];
  readonly limits: RoleLimitsValue;
}

/**
 * Builds the cache key of an account's roles (the roles editor and the team screens share it).
 *
 * @param accountId - The account whose roles are cached.
 * @returns The query key.
 */
export const createRolesQueryKey = (accountId: string) => ['roles', accountId] as const;

/** Cache key of the person's accounts. */
export const ACCOUNTS_QUERY_KEY = ['my-accounts'] as const;

const ROLE_FIELDS =
  'id name template memberCount permissions { area level export } limits { hideCustomerContact refundApprovalThresholdUsd }';

/**
 * Lists the accounts the person belongs to (the first is the current one until the
 * account hub, P1-08).
 *
 * @returns The accounts.
 * @throws GraphqlRequestError when signed out or unreachable.
 */
export async function fetchMyAccounts(): Promise<readonly AccountRef[]> {
  const result = await requestGraphql<{ myAccounts: AccountRef[] }>(
    '{ myAccounts { id name isOwner twoFactorSetupRequired permissions { area level export } } }',
  );
  return result.myAccounts;
}

/**
 * Reads an account's roles and its owner count.
 *
 * @param accountId - The account.
 * @returns Roles (templates first) and how many owners it has.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function fetchAccountRoles(
  accountId: string,
): Promise<{ ownerCount: number; roles: readonly AccountRole[] }> {
  const result = await requestGraphql<{
    accountRoles: { ownerCount: number; roles: AccountRole[] };
  }>(`query ($id: ID!) { accountRoles(accountId: $id) { ownerCount roles { ${ROLE_FIELDS} } } }`, {
    id: accountId,
  });
  return result.accountRoles;
}

/**
 * Creates a custom role ("New role", "Duplicate").
 *
 * @param accountId - The account.
 * @param draft - Name, grants and limits.
 * @returns The role.
 * @throws GraphqlRequestError `NAME_TAKEN`, `GRANT_EXCEEDS_OWN`, `VALIDATION`, `FORBIDDEN`.
 */
export async function createAccountRole(accountId: string, draft: RoleDraft): Promise<AccountRole> {
  const result = await requestGraphql<{ createRole: AccountRole }>(
    `mutation ($id: ID!, $input: RoleInput!) { createRole(accountId: $id, input: $input) { ${ROLE_FIELDS} } }`,
    { id: accountId, input: draft },
  );
  return result.createRole;
}

/**
 * Saves a role ("Save role").
 *
 * @param roleId - The role.
 * @param draft - Name, grants and limits.
 * @returns The role.
 * @throws GraphqlRequestError `NAME_TAKEN`, `GRANT_EXCEEDS_OWN`, `VALIDATION`, `FORBIDDEN`.
 */
export async function updateAccountRole(roleId: string, draft: RoleDraft): Promise<AccountRole> {
  const result = await requestGraphql<{ updateRole: AccountRole }>(
    `mutation ($id: ID!, $input: RoleInput!) { updateRole(roleId: $id, input: $input) { ${ROLE_FIELDS} } }`,
    { id: roleId, input: draft },
  );
  return result.updateRole;
}

/**
 * Deletes a custom role nobody holds.
 *
 * @param roleId - The role.
 * @returns Resolves once deleted.
 * @throws GraphqlRequestError `ROLE_IN_USE`, `FORBIDDEN`.
 */
export async function deleteAccountRole(roleId: string): Promise<void> {
  await requestGraphql<{ deleteRole: boolean }>('mutation ($id: ID!) { deleteRole(roleId: $id) }', {
    id: roleId,
  });
}
