/**
 * GraphQL operations of the team screens (09, 10, 55, 09b), typed from the API's schema
 * (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const TEAM_MEMBERS = parseGraphql(`
  query TeamMembers($id: ID!) {
    teamMembers(accountId: $id) {
      userId name email isOwner twoFactorEnabled twoFactorRequired lastActiveAt joinedAt
      stores { storeId storeName roleId roleName roleTemplate }
    }
  }
`);

/** A row of the team list (screen 09); dates are ISO strings. */
export type TeamMember = ResultOf<typeof TEAM_MEMBERS>['teamMembers'][number];

/** What the team screens read of an invitation. */
const INVITATION_FIELDS = parseGraphql(`
  fragment InvitationFields on TeamInvitation {
    id email name twoFactorRequired sentAt expiresAt stores { storeId roleId }
  }
`);

/** An invitation waiting for an answer. */
export type TeamInvitation = ResultOf<typeof INVITATION_FIELDS>;

/** A store and the role offered or held there. */
export type StoreRoleChoice = TeamInvitation['stores'][number];

const TEAM_INVITATIONS = parseGraphql(
  `query TeamInvitations($id: ID!) { teamInvitations(accountId: $id) { ...InvitationFields } }`,
  [INVITATION_FIELDS],
);

const INVITE_MEMBER = parseGraphql(
  `mutation InviteTeamMember($id: ID!, $input: InviteTeamMemberInput!) {
    inviteTeamMember(accountId: $id, input: $input) { ...InvitationFields }
  }`,
  [INVITATION_FIELDS],
);

/** What "Send invite" sends (screen 10). */
export type InvitationDraft = VariablesOf<typeof INVITE_MEMBER>['input'];

const RESEND_INVITATION = parseGraphql(
  `mutation ResendInvitation($id: ID!) { resendInvitation(invitationId: $id) { id } }`,
);

const REVOKE_INVITATION = parseGraphql(
  `mutation RevokeInvitation($id: ID!) { revokeInvitation(invitationId: $id) }`,
);

const UPDATE_MEMBER = parseGraphql(`
  mutation UpdateTeamMember($id: ID!, $user: ID!, $stores: [StoreRoleInput!]!) {
    updateTeamMember(accountId: $id, userId: $user, stores: $stores)
  }
`);

const REMOVE_MEMBER = parseGraphql(`
  mutation RemoveTeamMember($id: ID!, $user: ID!) { removeTeamMember(accountId: $id, userId: $user) }
`);

const TRANSFER_OWNERSHIP = parseGraphql(`
  mutation TransferAccountOwnership($id: ID!, $owner: ID!, $confirmation: String!) {
    transferAccountOwnership(accountId: $id, newOwnerUserId: $owner, confirmation: $confirmation)
  }
`);

const INVITATION_PREVIEW = parseGraphql(`
  query Invitation($token: String!) {
    invitation(token: $token) {
      accountName inviterName email name twoFactorRequired hasAccount expiresAt
      stores { storeId storeName roleName roleTemplate permissions { area level export } }
    }
  }
`);

/** What screen 55 shows. */
export type InvitationPreview = ResultOf<typeof INVITATION_PREVIEW>['invitation'];

/** A store an invitation offers, as screen 55 shows it. */
export type InvitationPreviewStore = InvitationPreview['stores'][number];

const ACCEPT_INVITATION = parseGraphql(`
  mutation AcceptInvitation($token: String!) {
    acceptInvitation(token: $token) { accountId storeIds twoFactorSetupRequired }
  }
`);

/** What accepting gives the person. */
export type AcceptedInvitation = ResultOf<typeof ACCEPT_INVITATION>['acceptInvitation'];

/**
 * Reads the account's team (screen 09).
 *
 * @param accountId - The account.
 * @returns Owners first, then members.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function fetchTeamMembers(accountId: string): Promise<readonly TeamMember[]> {
  return (await requestGraphql(TEAM_MEMBERS, { id: accountId })).teamMembers;
}

/**
 * Reads the invitations waiting for an answer (screen 09, "Pending invites").
 *
 * @param accountId - The account.
 * @returns Newest first.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function fetchTeamInvitations(accountId: string): Promise<readonly TeamInvitation[]> {
  return (await requestGraphql(TEAM_INVITATIONS, { id: accountId })).teamInvitations;
}

/**
 * Invites someone (screen 10 "Send invite"); the email goes out at once.
 *
 * @param accountId - The account.
 * @param draft - Address, name, stores and roles, two-factor, expiry.
 * @returns The invitation.
 * @throws GraphqlRequestError `ALREADY_MEMBER`, `GRANT_EXCEEDS_OWN`, `VALIDATION`, `EMAIL_FAILED`.
 */
export async function sendTeamInvitation(
  accountId: string,
  draft: InvitationDraft,
): Promise<TeamInvitation> {
  return (await requestGraphql(INVITE_MEMBER, { id: accountId, input: draft })).inviteTeamMember;
}

/**
 * Sends an invitation again with a new link.
 *
 * @param invitationId - The invitation.
 * @returns Resolves once sent.
 * @throws GraphqlRequestError `NOT_FOUND`, `FORBIDDEN`, `EMAIL_FAILED`.
 */
export async function resendTeamInvitation(invitationId: string): Promise<void> {
  await requestGraphql(RESEND_INVITATION, { id: invitationId });
}

/**
 * Cancels an invitation; its link stops working.
 *
 * @param invitationId - The invitation.
 * @returns Resolves once cancelled.
 * @throws GraphqlRequestError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function revokeTeamInvitation(invitationId: string): Promise<void> {
  await requestGraphql(REVOKE_INVITATION, { id: invitationId });
}

/**
 * Sets a member's roles in the stores the person manages ("Edit access").
 *
 * @param accountId - The account.
 * @param userId - The member.
 * @param stores - The roles to hold.
 * @returns Resolves once saved.
 * @throws GraphqlRequestError `OWNER_LOCKED`, `SELF`, `GRANT_EXCEEDS_OWN`, `FORBIDDEN`.
 */
export async function saveTeamMemberAccess(
  accountId: string,
  userId: string,
  stores: readonly StoreRoleChoice[],
): Promise<void> {
  await requestGraphql(UPDATE_MEMBER, { id: accountId, user: userId, stores: [...stores] });
}

/**
 * Removes a member from the account.
 *
 * @param accountId - The account.
 * @param userId - The member.
 * @returns Resolves once removed.
 * @throws GraphqlRequestError `OWNER_LOCKED`, `SELF`, `FORBIDDEN`.
 */
export async function removeTeamMemberAccess(accountId: string, userId: string): Promise<void> {
  await requestGraphql(REMOVE_MEMBER, { id: accountId, user: userId });
}

/**
 * Makes another member the owner (screen 09b).
 *
 * @param accountId - The account.
 * @param newOwnerUserId - The member taking over.
 * @param confirmation - The account's name, as typed.
 * @returns Resolves once transferred.
 * @throws GraphqlRequestError `TWO_FACTOR_REQUIRED`, `CONFIRMATION_MISMATCH`, `FORBIDDEN`.
 */
export async function transferOwnership(
  accountId: string,
  newOwnerUserId: string,
  confirmation: string,
): Promise<void> {
  await requestGraphql(TRANSFER_OWNERSHIP, { id: accountId, owner: newOwnerUserId, confirmation });
}

/**
 * Reads what an invitation link offers (screen 55), signed in or not.
 *
 * @param token - The token from the link.
 * @returns The preview.
 * @throws GraphqlRequestError `INVITATION_INVALID`, `RATE_LIMITED`.
 */
export async function fetchInvitationPreview(token: string): Promise<InvitationPreview> {
  return (await requestGraphql(INVITATION_PREVIEW, { token })).invitation;
}

/**
 * Accepts an invitation as the signed-in person ("Accept & join").
 *
 * @param token - The token from the link.
 * @returns The account and stores joined.
 * @throws GraphqlRequestError `INVITATION_INVALID`, `EMAIL_MISMATCH`, `ALREADY_MEMBER`.
 */
export async function acceptTeamInvitation(token: string): Promise<AcceptedInvitation> {
  return (await requestGraphql(ACCEPT_INVITATION, { token })).acceptInvitation;
}
