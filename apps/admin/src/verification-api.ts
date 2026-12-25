/**
 * GraphQL operations of the business verification screens (Figma 150–158, P5-03b), typed from
 * the API's schema (ADR-0015): the verification, the month's orders against the limit, and a
 * document's signed upload and confirmation.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { sendFileToStorage } from './products-api.ts';

const VERIFICATION_FIELDS = parseGraphql(`
  fragment StoreVerificationFields on StoreVerification {
    status businessType country legalName registrationNumber taxNumber industry monthlySales
    registeredAddress incorporatedOn
    owners { id fullName role ownershipPercent nationality identityStatus }
    documents { id kind fileName byteSize status rejectionReason uploadedAt }
    hasBankAccount missing reviewNote submittedAt verifiedAt recheckDueAt
  }
`);

/** The store's verification, as screens 150–158 show it. */
export type StoreVerificationRecord = ResultOf<typeof VERIFICATION_FIELDS>;

/** A verification's document. */
export type VerificationDocumentRecord = StoreVerificationRecord['documents'][number];

/** A document's kind. */
export type VerificationDocumentKind = VerificationDocumentRecord['kind'];

const STORE_VERIFICATION = parseGraphql(
  `query StoreVerification($storeId: ID!) {
    storeVerification(storeId: $storeId) { ...StoreVerificationFields }
  }`,
  [VERIFICATION_FIELDS],
);

const STORE_ORDER_USAGE = parseGraphql(`
  query StoreOrderUsage($storeId: ID!) {
    storeOrderUsage(storeId: $storeId) { ordersThisMonth limit }
  }
`);

/** The month's orders against the limit before verification (150, 156). */
export type StoreOrderUsageRecord = ResultOf<typeof STORE_ORDER_USAGE>['storeOrderUsage'];

const REQUEST_DOCUMENT_UPLOAD = parseGraphql(`
  mutation RequestVerificationDocumentUpload(
    $storeId: ID!
    $input: VerificationDocumentInput!
  ) {
    requestVerificationDocumentUpload(storeId: $storeId, input: $input) {
      url fields { name value }
    }
  }
`);

/** What a document's upload declares: its kind, name and size. */
export type VerificationDocumentInput = VariablesOf<typeof REQUEST_DOCUMENT_UPLOAD>['input'];

const CONFIRM_DOCUMENT = parseGraphql(`
  mutation ConfirmVerificationDocument($storeId: ID!, $kind: VerificationDocumentKind!) {
    confirmVerificationDocument(storeId: $storeId, kind: $kind) { id status }
  }
`);

/**
 * The query key of the store's verification and of its order usage.
 *
 * @param storeId - The store.
 * @param part - `verification` or `usage`.
 * @returns The key.
 */
export function buildVerificationQueryKey(
  storeId: string,
  part: 'verification' | 'usage',
): unknown[] {
  return ['verification', storeId, part];
}

/**
 * Reads the store's verification (150–158).
 *
 * @param storeId - The store.
 * @returns The verification; a draft before the first step.
 */
export async function requestStoreVerification(storeId: string): Promise<StoreVerificationRecord> {
  return (await requestGraphql(STORE_VERIFICATION, { storeId })).storeVerification;
}

/**
 * Reads the month's orders against the limit (needs orders: view).
 *
 * @param storeId - The store.
 * @returns The count and the limit (`null` for none).
 */
export async function requestStoreOrderUsage(storeId: string): Promise<StoreOrderUsageRecord> {
  return (await requestGraphql(STORE_ORDER_USAGE, { storeId })).storeOrderUsage;
}

/**
 * Uploads a document: asks for a signed form, sends the file straight to private storage,
 * then has the API check its real type and size. A replaced document of a verification that
 * needed action goes back to review once nothing else is rejected (157).
 *
 * @param storeId - The store.
 * @param kind - The document's kind.
 * @param file - The file.
 * @param onProgress - Called with the share sent, 0 to 1.
 * @returns Resolves once confirmed.
 * @throws GraphqlRequestError `VALIDATION` (too large), `INVALID_FILE` (not a PDF, JPEG or
 *   PNG), `LOCKED`; Error `UPLOAD_REFUSED` or `NETWORK` from storage.
 * @see sendFileToStorage - the upload itself.
 */
export async function submitVerificationDocument(
  storeId: string,
  kind: VerificationDocumentKind,
  file: File,
  onProgress: (share: number) => void,
): Promise<void> {
  const form = (
    await requestGraphql(REQUEST_DOCUMENT_UPLOAD, {
      storeId,
      input: { kind, fileName: file.name, byteSize: file.size },
    })
  ).requestVerificationDocumentUpload;
  await sendFileToStorage(form, file, onProgress);
  await requestGraphql(CONFIRM_DOCUMENT, { storeId, kind });
}

/** The wizard's steps, in order (151–155). */
export const VERIFICATION_STEPS = ['business', 'owners', 'documents', 'bank', 'review'] as const;

/** One of the wizard's steps. */
export type VerificationStep = (typeof VERIFICATION_STEPS)[number];

const SAVE_BUSINESS = parseGraphql(
  `mutation SaveVerificationBusiness($storeId: ID!, $input: VerificationBusinessInput!) {
    saveVerificationBusiness(storeId: $storeId, input: $input) { ...StoreVerificationFields }
  }`,
  [VERIFICATION_FIELDS],
);

/** Step 1's input (151). */
export type VerificationBusinessInput = VariablesOf<typeof SAVE_BUSINESS>['input'];

const SAVE_OWNER = parseGraphql(`
  mutation SaveVerificationOwner($storeId: ID!, $ownerId: ID, $input: VerificationOwnerInput!) {
    saveVerificationOwner(storeId: $storeId, ownerId: $ownerId, input: $input) { id }
  }
`);

/** An owner's input (152). */
export type VerificationOwnerInput = VariablesOf<typeof SAVE_OWNER>['input'];

const DELETE_OWNER = parseGraphql(`
  mutation DeleteVerificationOwner($storeId: ID!, $ownerId: ID!) {
    deleteVerificationOwner(storeId: $storeId, ownerId: $ownerId)
  }
`);

const START_IDENTITY_CHECK = parseGraphql(`
  mutation StartOwnerIdentityCheck($storeId: ID!, $ownerId: ID!) {
    startOwnerIdentityCheck(storeId: $storeId, ownerId: $ownerId)
  }
`);

const SUBMIT_VERIFICATION = parseGraphql(
  `mutation SubmitStoreVerification($storeId: ID!) {
    submitStoreVerification(storeId: $storeId) { ...StoreVerificationFields }
  }`,
  [VERIFICATION_FIELDS],
);

/**
 * Saves step 1: the business as registered (151).
 *
 * @param storeId - The store.
 * @param input - The business.
 * @returns The verification.
 * @throws GraphqlRequestError `VALIDATION` naming the field, `LOCKED`.
 */
export async function submitVerificationBusiness(
  storeId: string,
  input: VerificationBusinessInput,
): Promise<StoreVerificationRecord> {
  return (await requestGraphql(SAVE_BUSINESS, { storeId, input })).saveVerificationBusiness;
}

/**
 * Saves an owner or the manager (152): a new one without `ownerId`.
 *
 * @param storeId - The store.
 * @param ownerId - The owner to change, or `null`.
 * @param input - The owner.
 * @returns The owner's id.
 * @throws GraphqlRequestError `VALIDATION` (`ownershipPercent` past 100% or under 25% for a
 *   shareholder, `owners` past ten), `LOCKED`.
 */
export async function submitVerificationOwner(
  storeId: string,
  ownerId: string | null,
  input: VerificationOwnerInput,
): Promise<string> {
  return (await requestGraphql(SAVE_OWNER, { storeId, ownerId, input })).saveVerificationOwner.id;
}

/**
 * Removes an owner (152).
 *
 * @param storeId - The store.
 * @param ownerId - The owner.
 * @returns Resolves once removed.
 */
export async function requestOwnerRemoval(storeId: string, ownerId: string): Promise<void> {
  await requestGraphql(DELETE_OWNER, { storeId, ownerId });
}

/**
 * Starts an owner's identity check: the link the owner opens on a phone (152).
 *
 * @param storeId - The store.
 * @param ownerId - The owner.
 * @returns The link.
 * @throws GraphqlRequestError `INVALID_STATE` when already verified.
 */
export async function requestIdentityCheck(storeId: string, ownerId: string): Promise<string> {
  return (await requestGraphql(START_IDENTITY_CHECK, { storeId, ownerId })).startOwnerIdentityCheck;
}

/**
 * Sends the verification for review (155).
 *
 * @param storeId - The store.
 * @returns The verification, submitted.
 * @throws GraphqlRequestError `INCOMPLETE` naming the first missing item, `LOCKED`.
 */
export async function requestVerificationSubmission(
  storeId: string,
): Promise<StoreVerificationRecord> {
  return (await requestGraphql(SUBMIT_VERIFICATION, { storeId })).submitStoreVerification;
}

/**
 * Tells which of the wizard's steps are done, from what a submission still lacks
 * (`missing`: `business`, `owners`, `identity`, `documents.<kind>`, `bank`). The review step is
 * done once nothing is missing and the verification was sent.
 *
 * @param missing - What is missing.
 * @param sent - Whether the verification was sent.
 * @returns Each step with whether it is done.
 */
export function listVerificationStepStates(
  missing: readonly string[],
  sent: boolean,
): { readonly step: VerificationStep; readonly done: boolean }[] {
  const isMissing = (prefix: string) => missing.some((item) => item.startsWith(prefix));
  return VERIFICATION_STEPS.map((step) => ({
    step,
    done:
      step === 'owners'
        ? !isMissing('owners') && !isMissing('identity')
        : step === 'review'
          ? sent && missing.length === 0
          : !isMissing(step),
  }));
}
