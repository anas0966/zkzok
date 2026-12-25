/**
 * Pure rules of the business verification (P5-03): each step's input, the owners' shares, what
 * a submission still lacks, and the monthly order limit before verification.
 * @module verification
 */
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { MARKET_COUNTRY_CODES } from '../stores/catalog.ts';
import {
  BUSINESS_TYPES,
  DOCUMENT_KINDS,
  MONTHLY_SALES_BANDS,
  OWNER_ROLES,
  VERIFICATION_LIMITS,
  type BusinessType,
  type DocumentKind,
  type DocumentStatus,
  type IdentityStatus,
  type VerificationStatus,
} from './catalog.ts';
import { VerificationError } from './errors.ts';

const TEXT = z.string().trim().min(1).max(VERIFICATION_LIMITS.textLength);

/** Step 1 (screen 151): the business as its commercial registration names it. */
const BUSINESS_INPUT = z.object({
  businessType: z.enum(BUSINESS_TYPES),
  country: z.enum(MARKET_COUNTRY_CODES),
  legalName: TEXT,
  registrationNumber: TEXT,
  taxNumber: TEXT.nullish(),
  industry: TEXT,
  monthlySales: z.enum(MONTHLY_SALES_BANDS),
  registeredAddress: TEXT,
  // A business incorporated in the past (YYYY-MM-DD).
  incorporatedOn: z.iso
    .date()
    .refine((day) => day <= new Date().toISOString().slice(0, 10), 'in the future'),
});
/** Step 1's input as received; the country is checked against the markets. */
export type VerificationBusinessInput = Omit<z.input<typeof BUSINESS_INPUT>, 'country'> & {
  readonly country: string;
};

/** Step 2 (screen 152): an owner or the manager. */
const OWNER_INPUT = z.object({
  fullName: TEXT,
  role: z.enum(OWNER_ROLES),
  ownershipPercent: z.number().int().min(0).max(100),
  nationality: z.string().regex(/^[A-Z]{2}$/u),
});
export type VerificationOwnerInput = z.input<typeof OWNER_INPUT>;

/** A document about to be uploaded (screen 153). */
const DOCUMENT_INPUT = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  fileName: z.string().trim().min(1).max(255),
  byteSize: z.number().int().min(1).max(VERIFICATION_LIMITS.documentMaxBytes),
});
export type VerificationDocumentInput = z.input<typeof DOCUMENT_INPUT>;

/**
 * Parses step 1's input.
 *
 * @param input - The business details.
 * @returns The details, trimmed; no tax number becomes `null`.
 * @throws VerificationError `VALIDATION` naming the field.
 */
export function parseVerificationBusiness(input: unknown): z.output<typeof BUSINESS_INPUT> {
  return parseServiceInput(
    BUSINESS_INPUT,
    input,
    (field) => new VerificationError('VALIDATION', field),
  );
}

/**
 * Parses an owner's input. Shareholders own at least 25% (others need not be listed); the
 * manager may own nothing.
 *
 * @param input - The owner.
 * @returns The owner, trimmed.
 * @throws VerificationError `VALIDATION` naming the field.
 */
export function parseVerificationOwner(input: unknown): z.output<typeof OWNER_INPUT> {
  const owner = parseServiceInput(
    OWNER_INPUT,
    input,
    (field) => new VerificationError('VALIDATION', field),
  );
  if (
    owner.role === 'shareholder' &&
    owner.ownershipPercent < VERIFICATION_LIMITS.ownerThresholdPercent
  ) {
    throw new VerificationError('VALIDATION', 'ownershipPercent');
  }
  return owner;
}

/**
 * Parses a document about to be uploaded.
 *
 * @param input - Its kind, name and size.
 * @returns The document.
 * @throws VerificationError `VALIDATION` naming the field (`byteSize` over 10 MB).
 */
export function parseVerificationDocument(input: unknown): z.output<typeof DOCUMENT_INPUT> {
  return parseServiceInput(
    DOCUMENT_INPUT,
    input,
    (field) => new VerificationError('VALIDATION', field),
  );
}

/**
 * Checks that the owners' shares add up to 100% at most.
 *
 * @param shares - Every owner's share, in percent.
 * @throws VerificationError `VALIDATION` on `ownershipPercent` when over 100%.
 */
export function checkOwnershipTotal(shares: readonly number[]): void {
  if (shares.reduce((total, share) => total + share, 0) > 100) {
    throw new VerificationError('VALIDATION', 'ownershipPercent');
  }
}

/**
 * The documents a business must upload: the commercial registration, a proof of address and
 * the bank letter; a company also its articles of association. The VAT certificate is optional.
 *
 * @param businessType - The business's kind.
 * @returns The required kinds.
 */
export function listRequiredDocuments(businessType: BusinessType): DocumentKind[] {
  return DOCUMENT_KINDS.filter(
    (kind) => kind !== 'vatCertificate' && (kind !== 'articles' || businessType === 'company'),
  );
}

/** What a submission is checked against. */
export interface VerificationProgress {
  readonly businessType: BusinessType | null;
  readonly owners: readonly { readonly identityStatus: IdentityStatus }[];
  readonly documents: readonly { readonly kind: DocumentKind; readonly status: DocumentStatus }[];
  readonly hasBankAccount: boolean;
}

/**
 * Lists what a verification still lacks before it can be sent: the business details, an
 * owner, each owner's identity, the required documents, the bank account.
 *
 * @param progress - What the merchant has done.
 * @returns The missing items (`business`, `owners`, `identity`, `documents.<kind>`, `bank`);
 *   empty when it can be sent.
 */
export function listMissingVerificationItems(progress: VerificationProgress): string[] {
  const missing: string[] = [];
  if (!progress.businessType) missing.push('business');
  if (progress.owners.length === 0) missing.push('owners');
  if (progress.owners.some((owner) => owner.identityStatus !== 'verified'))
    missing.push('identity');
  const uploaded = new Set(
    progress.documents
      .filter((document) => document.status !== 'uploading' && document.status !== 'rejected')
      .map((document) => document.kind),
  );
  for (const kind of listRequiredDocuments(progress.businessType ?? 'company')) {
    if (!uploaded.has(kind)) missing.push(`documents.${kind}`);
  }
  if (!progress.hasBankAccount) missing.push('bank');
  return missing;
}

/**
 * Reads the monthly order limit that applies to a store now: none once verified or during
 * an existing store's grace; otherwise 50.
 *
 * @param verification - The store's verification, or `null` when it has none (limited).
 * @param now - The moment.
 * @returns The limit, or `null` for none.
 */
export function readMonthlyOrderLimit(
  verification: {
    readonly status: VerificationStatus;
    readonly orderLimitStartsAt: Date;
  } | null,
  now: Date,
): number | null {
  if (verification?.status === 'verified') return null;
  if (verification && verification.orderLimitStartsAt > now) return null;
  return VERIFICATION_LIMITS.monthlyOrders;
}

/**
 * The first moment of the month the orders are counted in (UTC).
 *
 * @param now - The moment.
 * @returns The month's start.
 */
export function readOrderMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * When a verification is checked again: 12 months after it (screen 158).
 *
 * @param verifiedAt - When the store was verified.
 * @returns The date.
 */
export function readVerificationRecheckDate(verifiedAt: Date): Date {
  const date = new Date(verifiedAt);
  date.setUTCMonth(date.getUTCMonth() + VERIFICATION_LIMITS.recheckMonths);
  return date;
}
