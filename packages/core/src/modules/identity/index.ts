/**
 * Public entry of the identity module (ADR-0012). The password policy has its own
 * dependency-free entry, `@zkzok/core/identity/password-policy`, for the browser.
 * @module identity
 */
export {
  BACKUP_CODE_COUNT,
  CLIENT_IP_HEADER,
  EMAIL_CODE_TTL_SECONDS,
  IDENTITY_BASE_PATH,
  IDENTITY_HTTP_ROUTES,
  MOBILE_APP_ORIGIN,
  IDENTITY_SECURITY_EVENTS,
  PASSWORD_POLICY_ERROR_CODE,
  PASSWORD_RESET_TTL_SECONDS,
  createIdentityAuth,
  type IdentityAuth,
  type IdentityAuthOptions,
  type IdentityLogger,
  type IdentitySecurityEvent,
  type IdentityRateLimitStorage,
  type SignedInUser,
} from './auth.ts';
export {
  IDENTITY_EMAIL_CATALOGS,
  renderIdentityEmail,
  type IdentityEmail,
  type RenderedEmail,
} from './emails.ts';
export { INVITATION_SIGN_UP_PATH, type ReadInvitedEmail } from './invitation-sign-up.ts';
export { listPasskeySummaries, type PasskeySummary } from './passkey-list.ts';
export { findUserIdByEmail, listUserProfiles, type UserProfile } from './users.ts';
export {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  findPasswordPolicyProblems,
  type PasswordPolicyProblem,
} from './password-policy.ts';
export {
  authAccounts,
  authPasskeys,
  authSessions,
  authTwoFactors,
  authVerifications,
  users,
} from './schema.ts';
