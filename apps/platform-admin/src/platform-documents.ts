/**
 * The platform admin's GraphQL documents and the shapes they return (P5-04). Each document is
 * checked against the platform schema by `test/platform-documents.test.ts`.
 * @module platform-admin
 */

/** The signed-in staff member (`platformViewer`). */
export interface PlatformViewer {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: 'ops' | 'risk' | 'finance';
}

/** A row of the merchants list (126). */
export interface PlatformMerchantRow {
  readonly id: string;
  readonly name: string;
  readonly ownerName: string | null;
  readonly ownerEmail: string | null;
  readonly storeCount: number;
  readonly plans: readonly string[];
  readonly countries: readonly string[];
  readonly inTrial: boolean;
  readonly closed: boolean;
  readonly verificationStatuses: readonly string[];
}

/** A page of a platform list. */
export interface PlatformListPage<Row> {
  readonly rows: readonly Row[];
  readonly total: number;
  readonly pageSize: number;
}

/** A store of a merchant (127). */
export interface PlatformMerchantStore {
  readonly id: string;
  readonly name: string;
  readonly subdomain: string;
  readonly primaryHost: string | null;
  readonly country: string;
  readonly plan: string | null;
  readonly trialEndsAt: string | null;
  readonly archivedAt: string | null;
  readonly verificationStatus: string;
}

/** A merchant (127). */
export interface PlatformMerchantDetail {
  readonly id: string;
  readonly name: string;
  readonly ownerName: string | null;
  readonly ownerEmail: string | null;
  readonly createdAt: string;
  readonly stores: readonly PlatformMerchantStore[];
}

/** A document of a verification under review (127b). */
export interface PlatformReviewDocument {
  readonly kind: string;
  readonly fileName: string;
  readonly byteSize: number;
  readonly status: 'uploading' | 'uploaded' | 'approved' | 'rejected';
  readonly rejectionReason: string | null;
  readonly uploadedAt: string | null;
}

/** An owner of a verification under review (127b). */
export interface PlatformReviewOwner {
  readonly id: string;
  readonly fullName: string;
  readonly role: string;
  readonly ownershipPercent: number;
  readonly nationality: string;
  readonly identityStatus: string;
}

/** A store's verification under review (127b). */
export interface PlatformStoreReview {
  readonly storeId: string;
  readonly storeName: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly status: string;
  readonly business: Readonly<
    Record<
      | 'businessType'
      | 'country'
      | 'legalName'
      | 'registrationNumber'
      | 'taxNumber'
      | 'industry'
      | 'monthlySales'
      | 'registeredAddress'
      | 'incorporatedOn',
      string | null
    >
  >;
  readonly owners: readonly PlatformReviewOwner[];
  readonly documents: readonly PlatformReviewDocument[];
  readonly bankName: string | null;
  readonly ibanMasked: string | null;
  readonly reviewNote: string | null;
  readonly submittedAt: string | null;
  readonly verifiedAt: string | null;
  readonly ordersThisMonth: number;
  readonly orderLimit: number | null;
}

/** One line of the platform's audit log (138). */
export interface PlatformAuditLine {
  readonly id: string;
  readonly createdAt: string;
  readonly staffName: string | null;
  readonly action: string;
  readonly targetLabel: string;
  readonly reason: string | null;
}

export const PLATFORM_VIEWER_QUERY = `query PlatformViewer { platformViewer { id name email role } }`;

export const PLATFORM_MERCHANTS_QUERY = `query PlatformMerchants($search: String, $tab: PlatformMerchantTab!, $page: Int!) {
  platformMerchants(search: $search, tab: $tab, page: $page) {
    total pageSize
    rows { id name ownerName ownerEmail storeCount plans countries inTrial closed verificationStatuses }
  }
}`;

export const PLATFORM_MERCHANT_QUERY = `query PlatformMerchant($id: ID!) {
  platformMerchant(id: $id) {
    id name ownerName ownerEmail createdAt
    stores { id name subdomain primaryHost country plan trialEndsAt archivedAt verificationStatus }
  }
}`;

/** The fields every review answer carries, shared by its query and its mutations. */
const REVIEW_FIELDS = `storeId storeName accountId accountName status
  business { businessType country legalName registrationNumber taxNumber industry monthlySales registeredAddress incorporatedOn }
  owners { id fullName role ownershipPercent nationality identityStatus }
  documents { kind fileName byteSize status rejectionReason uploadedAt }
  bankName ibanMasked reviewNote submittedAt verifiedAt ordersThisMonth orderLimit`;

export const PLATFORM_REVIEW_QUERY = `query PlatformStoreReview($storeId: ID!) {
  platformStoreReview(storeId: $storeId) { ${REVIEW_FIELDS} }
}`;

export const START_REVIEW_MUTATION = `mutation StartPlatformReview($storeId: ID!) {
  startPlatformReview(storeId: $storeId) { ${REVIEW_FIELDS} }
}`;

export const MARK_DOCUMENT_MUTATION = `mutation MarkPlatformDocument($storeId: ID!, $kind: PlatformDocumentKind!, $approved: Boolean!, $reason: String) {
  markPlatformDocument(storeId: $storeId, kind: $kind, approved: $approved, reason: $reason) { ${REVIEW_FIELDS} }
}`;

export const APPROVE_VERIFICATION_MUTATION = `mutation ApprovePlatformVerification($storeId: ID!) {
  approvePlatformVerification(storeId: $storeId) { ${REVIEW_FIELDS} }
}`;

export const REJECT_VERIFICATION_MUTATION = `mutation RejectPlatformVerification($storeId: ID!, $reason: String!) {
  rejectPlatformVerification(storeId: $storeId, reason: $reason) { ${REVIEW_FIELDS} }
}`;

export const OPEN_DOCUMENT_MUTATION = `mutation OpenPlatformDocument($storeId: ID!, $kind: PlatformDocumentKind!) {
  openPlatformDocument(storeId: $storeId, kind: $kind) { url fileName }
}`;

export const PLATFORM_AUDIT_QUERY = `query PlatformAuditEvents($search: String, $action: PlatformAction, $page: Int!) {
  platformAuditEvents(search: $search, action: $action, page: $page) {
    total pageSize
    rows { id createdAt staffName action targetLabel reason }
  }
}`;
