/**
 * The team module's part of the admin GraphQL API (screens 09, 10, 55, 09b). Listing needs
 * "settings: view" on the account and changes "settings: edit"; the service checks each
 * store and grant again. The invitation preview is the one public field: it answers only to
 * the holder of a link's token, and is rate-limited.
 * @module team
 */
import { GraphQLError } from 'graphql';
import type { DatabaseClient } from '@zkzok/db';
import {
  builder,
  readAuditOrigin,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import {
  AUDIT_CATEGORIES,
  AUDIT_PERIOD_DAYS,
  listAuditEvents,
  runAudited,
  type AuditAction,
  type AuditEvent,
  type AuditEventPage,
} from '../audit/index.ts';
import { listUserProfiles } from '../identity/index.ts';
import { listAccountStoreNames } from '../stores/index.ts';
import { AccountType, findAccountMemberRole } from '../accounts/index.ts';
import {
  AreaPermissionType,
  RoleTemplateEnum,
  filterVisibleStoreIds,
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
  resolveStoreRoles,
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

/** Events per page of screen 86, at most. */
const ACTIVITY_PAGE_MAX = 100;

const AuditCategoryEnum = builder.enumType('AuditCategory', { values: AUDIT_CATEGORIES });

const AuditEventType = builder.objectRef<AuditEvent>('AuditEvent').implement({
  description: 'One recorded action (screen 86).',
  fields: (t) => ({
    id: t.exposeID('id'),
    occurredAt: t.field({ type: 'DateTime', resolve: (event) => event.occurredAt }),
    actorType: t.exposeString('actorType'),
    actorUserId: t.exposeID('actorUserId', { nullable: true }),
    actorName: t.exposeString('actorName'),
    action: t.exposeString('action', {
      description: 'e.g. `team.invited`; see the audit catalog.',
    }),
    category: t.field({ type: AuditCategoryEnum, resolve: (event) => event.category }),
    storeIds: t.exposeIDList('storeIds'),
    details: t.string({
      description: 'The values that describe it, as JSON (names, addresses, plan…).',
      resolve: (event) => JSON.stringify(event.details),
    }),
    source: t.exposeString('source'),
    ipMasked: t.exposeString('ipMasked', { nullable: true }),
  }),
});

const AuditEventPageType = builder.objectRef<AuditEventPage>('AuditEventPage').implement({
  fields: (t) => ({
    events: t.field({ type: [AuditEventType], resolve: (page) => page.events }),
    nextCursor: t.exposeString('nextCursor', { nullable: true }),
  }),
});

const ActivityFilterInput = builder.inputType('ActivityFilterInput', {
  fields: (t) => ({
    storeId: t.id(),
    actorUserId: t.id(),
    category: t.field({ type: AuditCategoryEnum }),
    /** One of 1, 7, 30, 90, 365. */
    periodDays: t.int(),
    search: t.string(),
  }),
});

builder.objectField(AccountType, 'twoFactorSetupRequired', (t) =>
  t.boolean({
    description: 'True while the person must turn two-factor on to see this account.',
    resolve: async (account, _args, context) => {
      // The membership came with the account; the person's two-factor status is read only
      // when the account requires it (P2-01).
      if (account.role === 'owner' || !account.twoFactorRequired) return false;
      const { viewer, database } = requireViewer(context);
      return isTwoFactorSetupRequired(database, viewer.userId, account.id);
    },
  }),
);

builder.queryFields((t) => ({
  activityLog: t.field({
    type: AuditEventPageType,
    description:
      'The account’s activity log (screen 86), newest first. Owners see everything; members only their stores.',
    args: {
      accountId: t.arg.id({ required: true }),
      filter: t.arg({ type: ActivityFilterInput }),
      first: t.arg.int({ required: true }),
      after: t.arg.string(),
    },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'view' },
    }),
    resolve: async (_root, { accountId, filter, first, after }, context) => {
      const { viewer, database } = requireViewer(context);
      const periodDays = filter?.periodDays ?? null;
      if (periodDays !== null && !(AUDIT_PERIOD_DAYS as readonly number[]).includes(periodDays)) {
        throw new GraphQLError('Unknown period.', {
          extensions: { code: 'VALIDATION', field: 'periodDays' },
        });
      }
      const isOwner = (await findAccountMemberRole(database, viewer.userId, accountId)) === 'owner';
      const visibleStoreIds = isOwner
        ? null
        : await filterVisibleStoreIds(
            database,
            viewer.userId,
            accountId,
            (await listAccountStoreNames(database, accountId)).map((store) => store.id),
          );
      return listAuditEvents(database, viewer.userId, accountId, {
        visibleStoreIds,
        storeId: filter?.storeId ?? null,
        actorUserId: filter?.actorUserId ?? null,
        category: filter?.category ?? null,
        since: periodDays === null ? null : new Date(Date.now() - periodDays * 86_400_000),
        search: filter?.search ?? null,
        after: after ?? null,
        limit: Math.min(Math.max(first, 1), ACTIVITY_PAGE_MAX),
      });
    },
  }),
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

/**
 * Names the stores and roles of an invitation or access change, for the audit log (names
 * are kept as they were, so the log reads right after a rename).
 *
 * @param client - The database client (the action's transaction).
 * @param accountId - The account.
 * @param stores - Stores and roles.
 * @returns Store name, role name and template, per store.
 */
async function describeStoreRoles(
  client: DatabaseClient,
  accountId: string,
  stores: readonly StoreRole[],
): Promise<{ storeName: string; roleName: string; roleTemplate: string | null }[]> {
  return (await resolveStoreRoles(client, accountId, stores)).map(({ storeName, role }) => ({
    storeName: storeName ?? '',
    roleName: role?.name ?? '',
    roleTemplate: role?.template ?? null,
  }));
}

/**
 * Reads a member's name for the audit log.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @returns Their name, or an empty string.
 */
async function findMemberName(client: DatabaseClient, userId: string): Promise<string> {
  return (await listUserProfiles(client.db, [userId]))[0]?.name ?? '';
}

/**
 * Describes a resent or cancelled invitation for the audit log.
 *
 * @param action - Resent or revoked.
 * @param invitation - The invitation.
 * @returns The event.
 */
function describeInvitationEvent(action: AuditAction, invitation: TeamInvitation) {
  return {
    accountId: invitation.accountId,
    storeIds: invitation.stores.map((store) => store.storeId),
    action,
    details: { email: invitation.email },
  };
}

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
      const signedIn = requireViewer(context);
      const { viewer, mailer, appUrl } = signedIn;
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => inviteTeamMember(client, { mailer, appUrl }, viewer, accountId, input),
        async (invitation, client) => ({
          accountId,
          storeIds: invitation.stores.map((store) => store.storeId),
          action: 'team.invited',
          details: {
            email: invitation.email,
            stores: await describeStoreRoles(client, accountId, invitation.stores),
          },
        }),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  resendInvitation: t.field({
    type: TeamInvitationType,
    args: { invitationId: t.arg.id({ required: true }) },
    authScopes: { signedIn: true },
    resolve: (_root, { invitationId }, context) => {
      const signedIn = requireViewer(context);
      const { viewer, mailer, appUrl } = signedIn;
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => resendInvitation(client, { mailer, appUrl }, viewer, invitationId),
        (invitation) => describeInvitationEvent('team.inviteResent', invitation),
      ).catch(rethrowAsGraphqlError);
    },
  }),
  revokeInvitation: t.boolean({
    args: { invitationId: t.arg.id({ required: true }) },
    authScopes: { signedIn: true },
    resolve: async (_root, { invitationId }, context) => {
      const signedIn = requireViewer(context);
      await runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => revokeInvitation(client, signedIn.viewer.userId, invitationId),
        (invitation) => describeInvitationEvent('team.inviteRevoked', invitation),
      ).catch(rethrowAsGraphqlError);
      return true;
    },
  }),
  acceptInvitation: t.field({
    type: AcceptedInvitationType,
    args: { token: t.arg.string({ required: true }) },
    authScopes: { signedIn: true },
    resolve: (_root, { token }, context) => {
      const signedIn = requireViewer(context);
      return runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => acceptInvitation(client, signedIn.viewer, token),
        (accepted) => ({
          accountId: accepted.accountId,
          storeIds: accepted.storeIds,
          action: 'team.joined',
          details: {},
        }),
      ).catch(rethrowAsGraphqlError);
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
      const signedIn = requireViewer(context);
      await runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => updateTeamMember(client, signedIn.viewer.userId, accountId, userId, stores),
        async (_result, client) => ({
          accountId,
          storeIds: stores.map((store) => store.storeId),
          action: 'team.accessChanged',
          details: {
            memberName: await findMemberName(client, userId),
            stores: await describeStoreRoles(client, accountId, stores),
          },
        }),
      ).catch(rethrowAsGraphqlError);
      return true;
    },
  }),
  removeTeamMember: t.boolean({
    args: { accountId: t.arg.id({ required: true }), userId: t.arg.id({ required: true }) },
    authScopes: (_root, { accountId }) => ({
      accountAccess: { id: accountId, area: 'settings', access: 'edit' },
    }),
    resolve: async (_root, { accountId, userId }, context) => {
      const signedIn = requireViewer(context);
      await runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) => removeTeamMember(client, signedIn.viewer.userId, accountId, userId),
        async (_result, client) => ({
          accountId,
          action: 'team.memberRemoved',
          details: { memberName: await findMemberName(client, userId) },
        }),
      ).catch(rethrowAsGraphqlError);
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
      const signedIn = requireViewer(context);
      await runAudited(
        signedIn.database,
        readAuditOrigin(signedIn),
        (client) =>
          transferAccountOwnership(client, signedIn.viewer.userId, accountId, {
            newOwnerUserId,
            confirmation,
          }),
        async (_result, client) => ({
          accountId,
          action: 'team.ownershipTransferred',
          details: { newOwnerName: await findMemberName(client, newOwnerUserId) },
        }),
      ).catch(rethrowAsGraphqlError);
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
    'activityLog',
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
