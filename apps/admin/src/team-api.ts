/**
 * GraphQL operations of the team screens (09, 10, 55, 09b), typed for the admin.
 * @module admin
 */
import type { RoleTemplate } from '@zkzok/core/permissions/catalog';
import { requestGraphql } from './graphql-client.ts';
import type { AreaPermission } from './roles-api.ts';

/** A store and the role offered or held there. */
export interface StoreRoleChoice {
  readonly storeId: string;
  readonly roleId: string;
}

/** A store and the role a member holds there, with their names (role templates translated). */
type NamedStoreRole = StoreRoleChoice & {
  readonly storeName: string;
  readonly roleName: string;
  readonly roleTemplate: RoleTemplate | null;
};

/** A row of the team list (screen 09); dates are ISO strings. */
export interface TeamMember {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly isOwner: boolean;
  readonly twoFactorEnabled: boolean;
  /** Their invitation asked for two-factor and it is still off. */
  readonly twoFactorRequired: boolean;
  readonly joinedAt: string;
  readonly lastActiveAt: string | null;
  readonly stores: readonly NamedStoreRole[];
}

/** An invitation waiting for an answer. */
export interface TeamInvitation {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly twoFactorRequired: boolean;
  readonly sentAt: string;
  readonly expiresAt: string;
  readonly stores: readonly StoreRoleChoice[];
}

/** What "Send invite" sends (screen 10). */
export interface InvitationDraft {
  readonly email: string;
  readonly name: string | null;
  readonly stores: readonly StoreRoleChoice[];
  readonly twoFactorRequired: boolean;
  readonly expiresInDays: number;
}

/** A store an invitation offers, as screen 55 shows it. */
export interface InvitationPreviewStore {
  readonly storeId: string;
  readonly storeName: string;
  readonly roleName: string;
  readonly roleTemplate: RoleTemplate | null;
  readonly permissions: readonly AreaPermission[];
}

/** What screen 55 shows. */
export interface InvitationPreview {
  readonly accountName: string;
  readonly inviterName: string;
  readonly email: string;
  readonly name: string | null;
  readonly twoFactorRequired: boolean;
  readonly hasAccount: boolean;
  readonly expiresAt: string;
  readonly stores: readonly InvitationPreviewStore[];
}

/** What accepting gives the person. */
export interface AcceptedInvitation {
  readonly accountId: string;
  readonly storeIds: readonly string[];
  readonly twoFactorSetupRequired: boolean;
}

const MEMBER_FIELDS =
  'userId name email isOwner twoFactorEnabled twoFactorRequired lastActiveAt joinedAt stores { storeId storeName roleId roleName roleTemplate }';

const INVITATION_FIELDS =
  'id email name twoFactorRequired sentAt expiresAt stores { storeId roleId }';

/**
 * Reads the account's team (screen 09).
 *
 * @param accountId - The account.
 * @returns Owners first, then members.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function fetchTeamMembers(accountId: string): Promise<readonly TeamMember[]> {
  const result = await requestGraphql<{ teamMembers: TeamMember[] }>(
    `query ($id: ID!) { teamMembers(accountId: $id) { ${MEMBER_FIELDS} } }`,
    { id: accountId },
  );
  return result.teamMembers;
}

/**
 * Reads the invitations waiting for an answer (screen 09, "Pending invites").
 *
 * @param accountId - The account.
 * @returns Newest first.
 * @throws GraphqlRequestError `FORBIDDEN`, `NOT_FOUND`.
 */
export async function fetchTeamInvitations(accountId: string): Promise<readonly TeamInvitation[]> {
  const result = await requestGraphql<{ teamInvitations: TeamInvitation[] }>(
    `query ($id: ID!) { teamInvitations(accountId: $id) { ${INVITATION_FIELDS} } }`,
    { id: accountId },
  );
  return result.teamInvitations;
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
  const result = await requestGraphql<{ inviteTeamMember: TeamInvitation }>(
    `mutation ($id: ID!, $input: InviteTeamMemberInput!) { inviteTeamMember(accountId: $id, input: $input) { ${INVITATION_FIELDS} } }`,
    { id: accountId, input: draft },
  );
  return result.inviteTeamMember;
}

/**
 * Sends an invitation again with a new link.
 *
 * @param invitationId - The invitation.
 * @returns Resolves once sent.
 * @throws GraphqlRequestError `NOT_FOUND`, `FORBIDDEN`, `EMAIL_FAILED`.
 */
export async function resendTeamInvitation(invitationId: string): Promise<void> {
  await requestGraphql('mutation ($id: ID!) { resendInvitation(invitationId: $id) { id } }', {
    id: invitationId,
  });
}

/**
 * Cancels an invitation; its link stops working.
 *
 * @param invitationId - The invitation.
 * @returns Resolves once cancelled.
 * @throws GraphqlRequestError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function revokeTeamInvitation(invitationId: string): Promise<void> {
  await requestGraphql('mutation ($id: ID!) { revokeInvitation(invitationId: $id) }', {
    id: invitationId,
  });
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
  await requestGraphql(
    'mutation ($id: ID!, $user: ID!, $stores: [StoreRoleInput!]!) { updateTeamMember(accountId: $id, userId: $user, stores: $stores) }',
    { id: accountId, user: userId, stores },
  );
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
  await requestGraphql(
    'mutation ($id: ID!, $user: ID!) { removeTeamMember(accountId: $id, userId: $user) }',
    { id: accountId, user: userId },
  );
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
  await requestGraphql(
    'mutation ($id: ID!, $owner: ID!, $confirmation: String!) { transferAccountOwnership(accountId: $id, newOwnerUserId: $owner, confirmation: $confirmation) }',
    { id: accountId, owner: newOwnerUserId, confirmation },
  );
}

/**
 * Reads what an invitation link offers (screen 55), signed in or not.
 *
 * @param token - The token from the link.
 * @returns The preview.
 * @throws GraphqlRequestError `INVITATION_INVALID`, `RATE_LIMITED`.
 */
export async function fetchInvitationPreview(token: string): Promise<InvitationPreview> {
  const result = await requestGraphql<{ invitation: InvitationPreview }>(
    'query ($token: String!) { invitation(token: $token) { accountName inviterName email name twoFactorRequired hasAccount expiresAt stores { storeId storeName roleName roleTemplate permissions { area level export } } } }',
    { token },
  );
  return result.invitation;
}

/**
 * Accepts an invitation as the signed-in person ("Accept & join").
 *
 * @param token - The token from the link.
 * @returns The account and stores joined.
 * @throws GraphqlRequestError `INVITATION_INVALID`, `EMAIL_MISMATCH`, `ALREADY_MEMBER`.
 */
export async function acceptTeamInvitation(token: string): Promise<AcceptedInvitation> {
  const result = await requestGraphql<{ acceptInvitation: AcceptedInvitation }>(
    'mutation ($token: String!) { acceptInvitation(token: $token) { accountId storeIds twoFactorSetupRequired } }',
    { token },
  );
  return result.acceptInvitation;
}
