/**
 * The business verification's vocabulary (P5-03, screens 150–158): its states, business
 * types, owners' roles, identity checks and documents, and the order limit before it.
 * Dependency-free, so the admin shows exactly what the server checks.
 * @module verification
 */

/** Where a store's verification is. */
export const VERIFICATION_STATUSES = [
  'draft',
  'submitted',
  'inReview',
  'actionNeeded',
  'verified',
  'rejected',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** States in which the merchant may change the steps. */
export const EDITABLE_VERIFICATION_STATUSES: readonly VerificationStatus[] = [
  'draft',
  'actionNeeded',
];

/** Kinds of business (screen 151). */
export const BUSINESS_TYPES = ['company', 'soleProprietor', 'partnership'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** Expected monthly sales, in USD bands (screen 151). */
export const MONTHLY_SALES_BANDS = ['under5k', 'from5kTo25k', 'from25kTo100k', 'over100k'] as const;
export type MonthlySalesBand = (typeof MONTHLY_SALES_BANDS)[number];

/** What an owner or manager is (screen 152). */
export const OWNER_ROLES = ['director', 'shareholder', 'manager'] as const;
export type OwnerRole = (typeof OWNER_ROLES)[number];

/** An owner's identity check at the provider. */
export const IDENTITY_STATUSES = ['notStarted', 'pending', 'verified', 'failed'] as const;
export type IdentityStatus = (typeof IDENTITY_STATUSES)[number];

/** Documents of a verification (screens 153, 154). */
export const DOCUMENT_KINDS = [
  'commercialRegistration',
  'addressProof',
  'articles',
  'vatCertificate',
  'bankLetter',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Where a document is. */
export const DOCUMENT_STATUSES = ['uploading', 'uploaded', 'approved', 'rejected'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Limits of the verification. */
export const VERIFICATION_LIMITS = {
  /** Largest document, in bytes (10 MB, screen 153). */
  documentMaxBytes: 10_000_000,
  /** Owners and managers on one verification. */
  owners: 10,
  /** Share from which an owner must be listed, in percent. */
  ownerThresholdPercent: 25,
  /** Orders a month before the store is verified (screen 150). */
  monthlyOrders: 50,
  /** Orders a month at which the team is warned that the limit is near. */
  warningOrders: 40,
  /** Days existing stores had before the limit applied to them (owner's decision). */
  graceDays: 30,
  /** Months until a verification is checked again (screen 158). */
  recheckMonths: 12,
  /** Text fields, in characters. */
  textLength: 200,
} as const;
