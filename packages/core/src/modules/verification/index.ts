/**
 * The business verification module (P5-03): a store's KYB steps, owners and their identity
 * checks, documents in private storage, the submission and its review, and what other modules
 * ask of it (verified, the monthly order limit).
 * @module verification
 */
export * from './catalog.ts';
export { VerificationError, type VerificationErrorCode } from './errors.ts';
export {
  buildIdentityCheckReference,
  createSimulatedIdentityVerifier,
  parseIdentityCheckReference,
  type IdentityCheckRequest,
  type IdentityCheckStart,
  type IdentityVerifier,
} from './identity.ts';
export {
  checkOwnershipTotal,
  listMissingVerificationItems,
  listRequiredDocuments,
  readMonthlyOrderLimit,
  readOrderMonthStart,
  readVerificationRecheckDate,
  type VerificationBusinessInput,
  type VerificationDocumentInput,
  type VerificationOwnerInput,
} from './rules.ts';
export { storeVerifications, verificationDocuments, verificationOwners } from './schema.ts';
export {
  confirmVerificationDocument,
  deleteVerificationOwner,
  readStoreVerification,
  requestVerificationDocumentUpload,
  saveVerificationBusiness,
  saveVerificationOwner,
  startOwnerIdentityCheck,
  submitStoreVerification,
  type StoreVerificationRecord,
  type VerificationDocumentRecord,
  type VerificationDocumentUpload,
} from './service.ts';
export {
  applyIdentityCheckResult,
  approveStoreVerification,
  createVerificationDocumentLink,
  readVerificationForReview,
  REVIEW_LINK_TTL_SECONDS,
  type VerificationReviewRecord,
  isStoreVerified,
  readStoreOrderLimit,
  rejectStoreVerification,
  markVerificationDocument,
  startVerificationReview,
} from './review.ts';
export { registerVerificationGraphql } from './graphql.ts';
