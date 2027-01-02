/**
 * The platform admin (P5-04, ADR-0029): its staff, its reads across merchants, the business
 * verification review, and its own audit log.
 * @module platform
 */
export * from './catalog.ts';
export { PlatformError, type PlatformErrorCode } from './errors.ts';
export { platformAuditEvents, platformStaff, salesRequests } from './schema.ts';
export {
  SALES_BANDS,
  SALES_MARKETS,
  SALES_REQUEST_KINDS,
  SALES_STORE_COUNTS,
  SALES_TOPICS,
  parseSalesRequest,
  recordSalesRequest,
  renderSalesRequestEmail,
  submitSalesRequest,
  type SalesRequest,
  type SalesRequestDependencies,
} from './sales.ts';
export {
  addPlatformStaff,
  approvePlatformVerification,
  markPlatformDocument,
  findPlatformMerchant,
  listPlatformAuditEvents,
  listPlatformMerchants,
  openPlatformDocument,
  readPlatformStoreReview,
  recordPlatformAudit,
  rejectPlatformVerification,
  requirePlatformStaff,
  startPlatformReview,
  revokePlatformStaff,
  type PlatformAuditEntry,
  type PlatformAuditRow,
  type PlatformDocumentDecision,
  type PlatformMerchant,
  type PlatformMerchantRow,
  type PlatformMerchantStore,
  type PlatformPage,
  type PlatformReviewDependencies,
  type PlatformStaffMember,
  type PlatformStoreReview,
} from './service.ts';
export {
  createPlatformGraphqlSchema,
  listPlatformDocumentErrors,
  type PlatformGraphqlContext,
} from './graphql.ts';
export {
  listPlatformBillingPlans,
  listPlatformDunning,
  publishPlatformPlan,
  readPlatformBillingSummary,
  savePlatformPlanDraft,
  type PlatformBillingPlan,
  type PlatformBillingSummary,
  type PlatformDunningRow,
  type PlatformPlanTerms,
} from './billing.ts';
