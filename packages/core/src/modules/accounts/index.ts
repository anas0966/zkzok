/**
 * Public entry of the accounts module.
 * @module accounts
 */
export { ACCOUNT_ROLES, accountMembers, accounts, type AccountRole } from './schema.ts';
export { createAccountForOwner, listUserAccountIds, type NewAccount } from './service.ts';
