/**
 * GraphQL operations of the roles editor (screen 85), typed for the admin.
 * @module admin
 */
import { requestGraphql, startGraphqlRequestEarly } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const MY_ACCOUNTS = parseGraphql(`
  { myAccounts { id name isOwner twoFactorSetupRequired permissions { area level export } } }
`);

/** An account the person belongs to, with whether they own it and what they may do there. */
export type AccountRef = ResultOf<typeof MY_ACCOUNTS>['myAccounts'][number];

/** One row of the matrix. */
export type AreaPermission = AccountRef['permissions'][number];

/** What the roles editor reads of a role. */
const ROLE_FIELDS = parseGraphql(`
  fragment RoleFields on Role {
    id name template memberCount
    permissions { area level export }
    limits { hideCustomerContact refundApprovalThresholdUsd }
  }
`);

/** A role as the editor reads it. */
export type AccountRole = ResultOf<typeof ROLE_FIELDS>;

const ACCOUNT_ROLES = parseGraphql(
  `query AccountRoles($id: ID!) { accountRoles(accountId: $id) { ownerCount roles { ...RoleFields } } }`,
  [ROLE_FIELDS],
);

const CREATE_ROLE = parseGraphql(
  `mutation CreateRole($id: ID!, $input: RoleInput!) { createRole(accountId: $id, input: $input) { ...RoleFields } }`,
  [ROLE_FIELDS],
);

/** What "Save role" sends. */
export type RoleDraft = VariablesOf<typeof CREATE_ROLE>['input'];

const UPDATE_ROLE = parseGraphql(
  `mutation UpdateRole($id: ID!, $input: RoleInput!) { updateRole(roleId: $id, input: $input) { ...RoleFields } }`,
  [ROLE_FIELDS],
);

const DELETE_ROLE = parseGraphql(`mutation DeleteRole($id: ID!) { deleteRole(roleId: $id) }`);

/**
 * Builds the cache key of an account's roles (the roles editor and the team screens share it).
 *
 * @param accountId - The account whose roles are cached.
 * @returns The query key.
 */
export const createRolesQueryKey = (accountId: string) => ['roles', accountId] as const;

/** Cache key of the person's accounts. */
export const ACCOUNTS_QUERY_KEY = ['my-accounts'] as const;

/**
 * Lists the accounts the person belongs to (the switcher picks the current one).
 *
 * @returns The accounts.
 * @throws GraphqlRequestError when signed out or unreachable.
 */
export async function fetchMyAccounts(): Promise<readonly AccountRef[]> {
  const result = await requestGraphql(MY_ACCOUNTS);
  return result.myAccounts;
}

/**
 * Sends the person's accounts read from the early entry (P4-01); `fetchMyAccounts` then uses
 * its answer.
 *
 * @returns Nothing; the answer waits for `fetchMyAccounts`.
 * @see fetchMyAccounts - the same read.
 */
export function startMyAccountsReadEarly(): void {
  startGraphqlRequestEarly(MY_ACCOUNTS);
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
): Promise<ResultOf<typeof ACCOUNT_ROLES>['accountRoles']> {
  const result = await requestGraphql(ACCOUNT_ROLES, { id: accountId });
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
  const result = await requestGraphql(CREATE_ROLE, { id: accountId, input: draft });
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
  const result = await requestGraphql(UPDATE_ROLE, { id: roleId, input: draft });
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
  await requestGraphql(DELETE_ROLE, { id: roleId });
}
