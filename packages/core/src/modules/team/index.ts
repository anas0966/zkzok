/**
 * Public entry of the team module (P1-06).
 * @module team
 */
export { TEAM_EMAIL_CATALOGS, renderTeamEmail, type TeamInviteEmail } from './emails.ts';
export { registerTeamGraphql } from './graphql.ts';
export { teamInvitationStores, teamInvitations } from './schema.ts';
export {
  DEFAULT_INVITATION_EXPIRY_DAYS,
  INVITATION_EXPIRY_DAYS,
  TeamError,
  acceptInvitation,
  inviteTeamMember,
  isTwoFactorSetupRequired,
  listPendingInvitations,
  listTeamMembers,
  describeInvitation,
  readInvitedEmail,
  removeTeamMember,
  resendInvitation,
  resolveStoreRoles,
  revokeInvitation,
  transferAccountOwnership,
  updateTeamMember,
  type AcceptedInvitation,
  type InvitationPreview,
  type InviteInput,
  type ResolvedStoreRole,
  type TeamErrorCode,
  type TeamInvitation,
  type TeamMailContext,
  type TeamMember,
  type TransferInput,
} from './service.ts';
export { listStoreAlertRecipients, type StoreAlertRecipient } from './alerts.ts';
