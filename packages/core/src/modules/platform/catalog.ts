/**
 * The platform's staff and what they record (P5-04, ADR-0029): their roles, what each role
 * may do, and the closed list of actions written to the platform's audit log.
 * @module platform
 */

/** The roles of platform staff, apart from merchants' roles. */
export const PLATFORM_ROLES = ['ops', 'risk', 'finance'] as const;

/** A platform staff role. */
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** What a staff member does: read the platform admin, or decide on verifications. */
export type PlatformAccess = 'read' | 'review';

/** The roles that decide on business verifications; finance only reads. */
export const REVIEWING_ROLES: readonly PlatformRole[] = ['ops', 'risk'];

/** The actions of the platform's audit log. */
export const PLATFORM_ACTIONS = [
  'verification.reviewStarted',
  'verification.documentViewed',
  'verification.documentApproved',
  'verification.documentRejected',
  'verification.approved',
  'verification.rejected',
  'staff.added',
  'staff.suspended',
] as const;

/** An action of the platform's audit log. */
export type PlatformAction = (typeof PLATFORM_ACTIONS)[number];

/** The merchants list's tabs (126): all, in trial, a verification to review, closed. */
export const MERCHANT_TABS = ['all', 'trial', 'verification', 'closed'] as const;

/** A merchants list tab. */
export type MerchantTab = (typeof MERCHANT_TABS)[number];

/** Rows of the platform's lists per page. */
export const PLATFORM_PAGE_SIZE = 25;

/**
 * Tells whether a role may do something in the platform admin.
 *
 * @param role - The staff member's role.
 * @param access - What they want to do.
 * @returns True when allowed.
 */
export function isPlatformAccessAllowed(role: PlatformRole, access: PlatformAccess): boolean {
  return access === 'read' || REVIEWING_ROLES.includes(role);
}
