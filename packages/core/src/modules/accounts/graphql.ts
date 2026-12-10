/**
 * The accounts module's part of the admin GraphQL API: the accounts the signed-in person
 * belongs to (the admin picks the current one; the account hub arrives in P1-08).
 * @module accounts
 */
import { builder, requireViewer, type GraphqlAccountStanding } from '../../graphql/builder.ts';
import { listUserAccounts } from './service.ts';

/** An account as GraphQL serves it (the team module adds the two-factor hold). */
export const AccountType = builder.objectRef<GraphqlAccountStanding>('Account').implement({
  description: 'An account the signed-in person belongs to.',
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    isOwner: t.boolean({
      description: 'Whether the signed-in person owns it (archiving, new stores, ownership).',
      // Read with the account itself, no query of its own (P2-01).
      resolve: (account) => account.role === 'owner',
    }),
  }),
});

builder.queryField('myAccounts', (t) =>
  t.field({
    type: [AccountType],
    description: 'Accounts the signed-in person belongs to, oldest membership first.',
    authScopes: { signedIn: true },
    resolve: (_root, _args, context) => {
      const { viewer, database, access } = requireViewer(context);
      // The access checks of this request reuse the same list (P2-01).
      return access ? access.accounts() : listUserAccounts(database, viewer.userId);
    },
  }),
);

/**
 * Marks the accounts module's GraphQL types as registered (importing this file adds them).
 *
 * @returns The root fields it adds.
 */
export function registerAccountGraphql(): readonly string[] {
  return ['myAccounts'];
}
