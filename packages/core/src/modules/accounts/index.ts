/**
 * Public entry of the accounts module.
 * @module accounts
 */
export { ACCOUNT_ROLES, accountMembers, accounts, type AccountRole } from './schema.ts';
export {
  countAccountOwners,
  createAccountForOwner,
  findAccountMemberRole,
  listUserAccountIds,
  listUserAccounts,
  type AccountSummary,
  type NewAccount,
} from './service.ts';
export { registerAccountGraphql } from './graphql.ts';
