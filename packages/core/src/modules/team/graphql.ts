/**
 * The team module's part of the admin GraphQL API (screens 09, 10, 55, 09b). Listing needs
 * "settings: view" on the account and changes "settings: edit"; the service checks each
 * store and grant again. The invitation preview is the one public field: it answers only to
 * the holder of a link's token, and is rate-limited.
 * @module team
 */
import { GraphQLError } from 'graphql';
import { builder, requireViewer, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import { AccountType } from '../accounts/index.ts';
import {
  AreaPermissionType,
  RoleTemplateEnum,
  listAreaPermissions,
  type StoreRole,
} from '../permissions/index.ts';
import {
  acceptInvitation,
  inviteTeamMember,
  isTwoFactorSetupRequired,
  listPendingInvitations,
  listTeamMembers,
  describeInvitation,
  removeTeamMember,
  resendInvitation,
  revokeInvitation,
  transferAccountOwnership,
  updateTeamMember,
  type AcceptedInvitation,
  type InvitationPreview,
  type InvitationPreviewStore,
  type TeamInvitation,
  type TeamMember,
  type TeamMemberStore,
} from './service.ts';

/** Previews per client and minute: enough to open a link, too few to guess tokens. */
const INVITATION_PREVIEW_LIMIT = { window: 60, max: 20 } as const;

const StoreRoleType = builder.objectRef<StoreRole>('StoreRole').implement({
  fields: (t) => ({
    storeId: t.exposeID('storeId'),
    roleId: t.exposeID('roleId'),
  }),
});

const TeamMemberStoreType = builder.objectRef<TeamMemberStore>('TeamMemberStore').implement({
  fields: (t) => ({
    storeId: t.exposeID('storeId'),
    storeName: t.exposeString('storeName'),
    roleId: t.exposeID('roleId'),
    roleName: t.exposeString('roleName'),
    roleTemplate: t.field({
      type: RoleTemplateEnum,
      nullable: true,
      resolve: (store) => store.roleTemplate,
    }),
  }),
});

const TeamMemberType = builder.objectRef<TeamMember>('TeamMember').implement({
  description: 'A member of the account, with their roles in the stores the asker can see.',
  fields: (t) => ({
    userId: t.exposeID('userId'),
    name: t.exposeString('name'),
    email: t.exposeString('email'),
    isOwner: t.exposeBoolean('isOwner'),
    twoFactorEnabled: t.exposeBoolean('twoFactorEnabled'),
    twoFactorRequired: t.exposeBoolean('twoFactorRequired'),
    lastActiveAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (member) => member.lastActiveAt,
    }),
    joinedAt: t.field({ type: 'DateTime', resolve: (member) => member.joinedAt }),
    stores: t.field({ type: [TeamMemberStoreType], resolve: (member) => member.stores }),
  }),
});

const TeamInvitationType = builder.objectRef<TeamInvitation>('TeamInvitation').implement({
  description: 'An invitation waiting for an answer.',
  fields: (t) => ({
    id: t.exposeID('id'),
    email: t.exposeString('email'),
    name: t.exposeString('name', { nullable: true }),
    twoFactorRequired: t.exposeBoolean('twoFactorRequired'),
    sentAt: t.field({ type: 'DateTime', resolve: (invitation) => invitation.createdAt }),
    expiresAt: t.field({ type: 'DateTime', resolve: (invitation) => invitation.expiresAt }),
    stores: t.field({ type: [StoreRoleType], resolve: (invitation) => invitation.stores }),
  }),
});

const InvitationPreviewStoreType = builder
  .objectRef<InvitationPreviewStore>('InvitationPreviewStore')
  .implement({
    fields: (t) => ({
      storeId: t.exposeID('storeId'),
      storeName: t.exposeString('storeName'),
      roleName: t.exposeString('roleName'),
      roleTemplate: t.field({
        type: RoleTemplateEnum,
        nullable: true,
        resolve: (store) => store.roleTemplate,
      }),
      permissions: t.field({
        type: [AreaPermissionType],
        resolve: (store) => listAreaPermissions(store.permissions),
      }),
    }),
  });

const InvitationPreviewType = builder.objectRef<InvitationPreview>('InvitationPreview').implement({
  description: 'What an invitation link offers (screen 55).',
  fields: (t) => ({
    accountName: t.exposeString('accountName'),
    inviterName: t.exposeString('inviterName'),
    email: t.exposeString('email'),
    name: t.exposeString('name', { nullable: true }),
    twoFactorRequired: t.exposeBoolean('twoFactorRequired'),
    hasAccount: t.exposeBoolean('hasAccount'),
    expiresAt: t.field({ type: 'DateTime', resolve: (preview) => preview.expiresAt }),
    stores: t.field({ type: [InvitationPreviewStoreType], resolve: (preview) => preview.stores }),
  }),
});

const AcceptedInvitationType = builder
  .objectRef<AcceptedInvitation>('AcceptedInvitation')
  .implement({
    fields: (t) => ({
      accountId: t.exposeID('accountId'),
      storeIds: t.exposeIDList('storeIds'),
      twoFactorSetupRequired: t.exposeBoolean('twoFactorSetupRequired'),
    }),
  });

const StoreRoleInput = builder.inputType('StoreRoleInput', {
  fields: (t) => ({
    storeId: t.id({ required: true }),
    roleId: t.id({ required: true }),
  }),
});

const InviteInput = builder.inputType('InviteTeamMemberInput', {
  fields: (t) => ({
    email: t.string({ required: true }),
    name: t.string(),
    stores: t.field({ type: [StoreRoleInput], required: true }),
    twoFactorRequired: t.boolean({ required: true }),
    expiresInDays: t.int({ required: true }),
  }),
});

builder.objectField(AccountType, 'twoFactorSetupRequired', (t) =>
  t.boolean({
    description: 'True while the person must turn two-factor on to see this account.',
    resolve: (account, _args, context) => {
      const { viewer, database } = requireViewer(context);
      return isTwoFactorSetupRequired(database, viewer.userId, account.id);
    },
  }),
);

builder.queryFields((t) => ({
  teamMembers: t.field({
    type: [TeamMemberType],
    description: 'The account’s team (screen 09).',
    args: { accountId: t.arg.id({ required: true }) },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'view' },
    }),
    resolve: (_root, { accountId }, context) => {
      const { viewer, database } = requireViewer(context);
      return listTeamMembers(database, viewer.userId, accountId).catch(rethrowAsGraphqlError);
    },
  }),
  teamInvitations: t.field({
    type: [TeamInvitationType],
    description: 'Invitations waiting for an answer (screen 09, "Pending invites").',
    args: { accountId: t.arg.id({ required: true }) },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'view' },
    }),
    resolve: (_root, { accountId }, context) => {
      const { viewer, database } = requireViewer(context);
      return listPendingInvitations(database, viewer.userId, accountId).catch(
        rethrowAsGraphqlError,
      );
    },
  }),
  invitation: t.field({
    type: InvitationPreviewType,
    description: 'What an invitation link offers; open to its holder, signed in or not.',
    args: { token: t.arg.string({ required: true }) },
    authScopes: { public: true },
    resolve: async (_root, { token }, context) => {
      const decision = await context.consumeRateLimit('invitation', INVITATION_PREVIEW_LIMIT);
      if (!decision.allowed) {
        throw new GraphQLError('Too many attempts.', { extensions: { code: 'RATE_LIMITED' } });
      }
      return describeInvitation(context.database, token).catch(rethrowAsGraphqlError);
    },
  }),
}));

builder.mutationFields((t) => ({
  inviteTeamMember: t.field({
    type: TeamInvitationType,
    args: {
      accountId: t.arg.id({ required: true }),
      input: t.arg({ type: InviteInput, required: true }),
    },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'edit' },
    }),
    resolve: (_root, { accountId, input }, context) => {
      const { viewer, database, mailer, appUrl } = requireViewer(context);
      return inviteTeamMember(database, { mailer, appUrl }, viewer, accountId, input).catch(
        rethrowAsGraphqlError,
      );
    },
  }),
  resendInvitation: t.field({
    type: TeamInvitationType,
    args: { invitationId: t.arg.id({ required: true }) },
    authScopes: { signedIn: true },
    resolve: (_root, { invitationId }, context) => {
      const { viewer, database, mailer, appUrl } = requireViewer(context);
      return resendInvitation(database, { mailer, appUrl }, viewer, invitationId).catch(
        rethrowAsGraphqlError,
      );
    },
  }),
  revokeInvitation: t.boolean({
    args: { invitationId: t.arg.id({ required: true }) },
    authScopes: { signedIn: true },
    resolve: async (_root, { invitationId }, context) => {
      const { viewer, database } = requireViewer(context);
      await revokeInvitation(database, viewer.userId, invitationId).catch(rethrowAsGraphqlError);
      return true;
    },
  }),
  acceptInvitation: t.field({
    type: AcceptedInvitationType,
    args: { token: t.arg.string({ required: true }) },
    authScopes: { signedIn: true },
    resolve: (_root, { token }, context) => {
      const { viewer, database } = requireViewer(context);
      return acceptInvitation(database, viewer, token).catch(rethrowAsGraphqlError);
    },
  }),
  updateTeamMember: t.boolean({
    args: {
      accountId: t.arg.id({ required: true }),
      userId: t.arg.id({ required: true }),
      stores: t.arg({ type: [StoreRoleInput], required: true }),
    },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'edit' },
    }),
    resolve: async (_root, { accountId, userId, stores }, context) => {
      const { viewer, database } = requireViewer(context);
      await updateTeamMember(database, viewer.userId, accountId, userId, stores).catch(
        rethrowAsGraphqlError,
      );
      return true;
    },
  }),
  removeTeamMember: t.boolean({
    args: { accountId: t.arg.id({ required: true }), userId: t.arg.id({ required: true }) },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'edit' },
    }),
    resolve: async (_root, { accountId, userId }, context) => {
      const { viewer, database } = requireViewer(context);
      await removeTeamMember(database, viewer.userId, accountId, userId).catch(
        rethrowAsGraphqlError,
      );
      return true;
    },
  }),
  transferAccountOwnership: t.boolean({
    args: {
      accountId: t.arg.id({ required: true }),
      newOwnerUserId: t.arg.id({ required: true }),
      confirmation: t.arg.string({ required: true }),
    },
    // The service checks the asker owns the account (settings alone is not enough).
    authScopes: { signedIn: true },
    resolve: async (_root, { accountId, newOwnerUserId, confirmation }, context) => {
      const { viewer, database } = requireViewer(context);
      await transferAccountOwnership(database, viewer.userId, accountId, {
        newOwnerUserId: newOwnerUserId,
        confirmation,
      }).catch(rethrowAsGraphqlError);
      return true;
    },
  }),
}));

/**
 * Marks the team module's GraphQL types as registered (importing this file adds them).
 *
 * @returns The root fields it adds.
 */
export function registerTeamGraphql(): readonly string[] {
  return [
    'teamMembers',
    'teamInvitations',
    'invitation',
    'inviteTeamMember',
    'resendInvitation',
    'revokeInvitation',
    'acceptInvitation',
    'updateTeamMember',
    'removeTeamMember',
    'transferAccountOwnership',
  ];
}
