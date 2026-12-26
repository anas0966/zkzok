/**
 * The merchant's side of the business verification (P5-03, screens 150–158): reading it, the
 * steps saved one at a time, the owners and their identity checks, the documents uploaded to
 * private storage, and the submission. Read with settings: view; changed with settings: edit.
 * The bank account is the store's payment settings (P4-03b).
 * @module verification
 */
import { randomUUID } from 'node:crypto';
import {
  runInTenantContext,
  type DatabaseClient,
  type TenantContext,
  type TenantTransaction,
} from '@zkzok/db';
import { asc, eq } from 'drizzle-orm';
import { readStorePaymentSettings } from '../checkout/index.ts';
import { detectDocumentType, type MediaStorage, type UploadForm } from '../media/index.ts';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import {
  EDITABLE_VERIFICATION_STATUSES,
  VERIFICATION_LIMITS,
  type DocumentKind,
} from './catalog.ts';
import { VerificationError } from './errors.ts';
import { buildIdentityCheckReference, type IdentityVerifier } from './identity.ts';
import {
  checkOwnershipTotal,
  listMissingVerificationItems,
  parseVerificationBusiness,
  parseVerificationDocument,
  parseVerificationOwner,
  type VerificationBusinessInput,
  type VerificationDocumentInput,
  type VerificationOwnerInput,
} from './rules.ts';
import { storeVerifications, verificationDocuments, verificationOwners } from './schema.ts';

type VerificationRow = typeof storeVerifications.$inferSelect;
type OwnerRow = typeof verificationOwners.$inferSelect;
type DocumentRow = typeof verificationDocuments.$inferSelect;

/** A document as the merchant sees it: its name and state, never its content. */
export type VerificationDocumentRecord = Pick<
  DocumentRow,
  'id' | 'kind' | 'fileName' | 'byteSize' | 'status' | 'rejectionReason' | 'uploadedAt'
>;

/** A store's verification (screens 150–158). */
export interface StoreVerificationRecord {
  readonly status: VerificationRow['status'];
  readonly business: Pick<
    VerificationRow,
    | 'businessType'
    | 'country'
    | 'legalName'
    | 'registrationNumber'
    | 'taxNumber'
    | 'industry'
    | 'monthlySales'
    | 'registeredAddress'
    | 'incorporatedOn'
  >;
  readonly owners: readonly OwnerRow[];
  readonly documents: readonly VerificationDocumentRecord[];
  /** Whether the payment settings hold a bank account. */
  readonly hasBankAccount: boolean;
  /** What a submission still lacks (`listMissingVerificationItems`). */
  readonly missing: readonly string[];
  readonly reviewNote: string | null;
  readonly submittedAt: Date | null;
  readonly verifiedAt: Date | null;
  readonly recheckDueAt: Date | null;
}

/** A document's signed upload: the record, and the form the browser posts. */
export interface VerificationDocumentUpload {
  readonly document: VerificationDocumentRecord;
  readonly form: UploadForm;
}

/** How long a document's upload form stays valid, in seconds. */
const UPLOAD_TTL_SECONDS = 600;

/**
 * Checks the member's access to the store's verification: settings, as the payment settings.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's scope.
 * @throws VerificationError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requireVerificationAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
) {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new VerificationError(scope);
  return scope;
}

/**
 * Reads the store's verification row, creating it on first use.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns The row.
 */
async function ensureVerificationRow(
  tx: TenantTransaction,
  storeId: string,
): Promise<VerificationRow> {
  await tx.insert(storeVerifications).values({ storeId }).onConflictDoNothing();
  const [row] = await tx.select().from(storeVerifications);
  if (!row) throw new Error('The verification was not recorded.');
  return row;
}

/**
 * Reads the verification for a change, refusing one already sent.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns The row.
 * @throws VerificationError `LOCKED` when it is being reviewed or decided.
 */
async function requireEditableVerification(
  tx: TenantTransaction,
  storeId: string,
): Promise<VerificationRow> {
  const row = await ensureVerificationRow(tx, storeId);
  if (!EDITABLE_VERIFICATION_STATUSES.includes(row.status)) throw new VerificationError('LOCKED');
  return row;
}

/**
 * Describes a document without its storage key.
 *
 * @param row - The document.
 * @returns The record.
 */
function describeVerificationDocument(row: DocumentRow): VerificationDocumentRecord {
  return {
    id: row.id,
    kind: row.kind,
    fileName: row.fileName,
    byteSize: row.byteSize,
    status: row.status,
    rejectionReason: row.rejectionReason,
    uploadedAt: row.uploadedAt,
  };
}

/**
 * Reads a store's verification in a context already resolved: the merchant's (their settings
 * access) or the store's own (the platform's review).
 *
 * @param client - The database client.
 * @param context - The store's context.
 * @param storeId - The store.
 * @param hasBankAccount - Whether the payment settings hold a bank account.
 * @returns The verification and what it still lacks.
 * @see readStoreVerification - the merchant's read.
 * @see readVerificationForReview - the platform's read.
 */
export async function readVerificationRecord(
  client: DatabaseClient,
  context: TenantContext,
  storeId: string,
  hasBankAccount: boolean,
): Promise<StoreVerificationRecord> {
  const { row, owners, documents } = await runInTenantContext(client, context, async (tx) => ({
    row: await ensureVerificationRow(tx, storeId),
    owners: await tx.select().from(verificationOwners).orderBy(asc(verificationOwners.createdAt)),
    documents: await tx.select().from(verificationDocuments),
  }));
  return {
    status: row.status,
    business: {
      businessType: row.businessType,
      country: row.country,
      legalName: row.legalName,
      registrationNumber: row.registrationNumber,
      taxNumber: row.taxNumber,
      industry: row.industry,
      monthlySales: row.monthlySales,
      registeredAddress: row.registeredAddress,
      incorporatedOn: row.incorporatedOn,
    },
    owners,
    documents: documents.map(describeVerificationDocument),
    hasBankAccount,
    missing: listMissingVerificationItems({
      businessType: row.businessType,
      owners,
      documents,
      hasBankAccount,
    }),
    reviewNote: row.reviewNote,
    submittedAt: row.submittedAt,
    verifiedAt: row.verifiedAt,
    recheckDueAt: row.recheckDueAt,
  };
}

/**
 * Reads the store's verification with its owners, documents, bank account and what is missing.
 *
 * @param client - The database client.
 * @param userId - Who reads (needs settings: view).
 * @param storeId - The store.
 * @returns The verification; a draft before the first step.
 * @throws VerificationError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStoreVerification(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreVerificationRecord> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'view');
  const payments = await readStorePaymentSettings(client, userId, storeId);
  const hasBankAccount = Boolean(
    payments.bankTransfer.ibanMasked && payments.bankTransfer.accountHolder,
  );
  return readVerificationRecord(client, scope.context, storeId, hasBankAccount);
}

/**
 * Saves step 1: the business as its commercial registration names it (screen 151).
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param input - The business details.
 * @returns The verification.
 * @throws VerificationError `VALIDATION`, `LOCKED`, `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function saveVerificationBusiness(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: VerificationBusinessInput,
): Promise<StoreVerificationRecord> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  const business = parseVerificationBusiness(input);
  await runInTenantContext(client, scope.context, async (tx) => {
    const row = await requireEditableVerification(tx, storeId);
    await tx
      .update(storeVerifications)
      .set({ ...business, taxNumber: business.taxNumber ?? null, updatedAt: new Date() })
      .where(eq(storeVerifications.id, row.id));
  });
  return readStoreVerification(client, userId, storeId);
}

/**
 * Saves an owner or the manager (screen 152): a new one without `ownerId`. Changing a name or
 * nationality starts the identity check again.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param ownerId - The owner to change, or `null` for a new one.
 * @param input - The owner.
 * @returns The owner.
 * @throws VerificationError `VALIDATION` (`ownershipPercent` over 100% in all, `owners` past
 *   ten), `LOCKED`, `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function saveVerificationOwner(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  ownerId: string | null,
  input: VerificationOwnerInput,
): Promise<OwnerRow> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  const owner = parseVerificationOwner(input);
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireEditableVerification(tx, storeId);
    const owners = await tx.select().from(verificationOwners);
    const current = ownerId ? owners.find((row) => row.id === ownerId) : undefined;
    if (ownerId && !current) throw new VerificationError('NOT_FOUND');
    if (!current && owners.length >= VERIFICATION_LIMITS.owners) {
      throw new VerificationError('VALIDATION', 'owners');
    }
    checkOwnershipTotal([
      ...owners.filter((row) => row.id !== ownerId).map((row) => row.ownershipPercent),
      owner.ownershipPercent,
    ]);
    if (current) {
      const samePerson =
        current.fullName === owner.fullName && current.nationality === owner.nationality;
      const [updated] = await tx
        .update(verificationOwners)
        .set({
          ...owner,
          ...(samePerson ? {} : { identityStatus: 'notStarted', identityCheckId: null }),
        })
        .where(eq(verificationOwners.id, current.id))
        .returning();
      return updated ?? current;
    }
    const [created] = await tx
      .insert(verificationOwners)
      .values({ storeId, ...owner })
      .returning();
    if (!created) throw new Error('The owner was not recorded.');
    return created;
  });
}

/**
 * Removes an owner from the verification.
 *
 * @param client - The database client.
 * @param userId - Who removes (needs settings: edit).
 * @param storeId - The store.
 * @param ownerId - The owner.
 * @returns The removed owner, for the audit log.
 * @throws VerificationError `NOT_FOUND`, `LOCKED`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteVerificationOwner(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  ownerId: string,
): Promise<OwnerRow> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireEditableVerification(tx, storeId);
    const [removed] = await tx
      .delete(verificationOwners)
      .where(eq(verificationOwners.id, ownerId))
      .returning();
    if (!removed) throw new VerificationError('NOT_FOUND');
    return removed;
  });
}

/**
 * Starts an owner's identity check at the provider: the link the owner opens on a phone to
 * photograph the ID and take a selfie (screen 152).
 *
 * @param client - The database client.
 * @param verifier - The identity provider.
 * @param userId - Who starts it (needs settings: edit).
 * @param storeId - The store.
 * @param ownerId - The owner.
 * @returns The link.
 * @throws VerificationError `NOT_FOUND`, `LOCKED`, `INVALID_STATE` (already verified),
 *   `FORBIDDEN`, `ARCHIVED`.
 */
export async function startOwnerIdentityCheck(
  client: DatabaseClient,
  verifier: IdentityVerifier,
  userId: string,
  storeId: string,
  ownerId: string,
): Promise<string> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  const owner = await runInTenantContext(client, scope.context, async (tx) => {
    await requireEditableVerification(tx, storeId);
    const [row] = await tx
      .select()
      .from(verificationOwners)
      .where(eq(verificationOwners.id, ownerId));
    if (!row) throw new VerificationError('NOT_FOUND');
    if (row.identityStatus === 'verified') throw new VerificationError('INVALID_STATE');
    return row;
  });
  const check = await verifier.startIdentityCheck({
    reference: buildIdentityCheckReference(storeId, owner.id),
    fullName: owner.fullName,
    nationality: owner.nationality,
  });
  await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(verificationOwners)
      .set({ identityStatus: 'pending', identityCheckId: check.checkId })
      .where(eq(verificationOwners.id, owner.id)),
  );
  return check.url;
}

/**
 * Signs the upload of a document to private storage (screens 153, 154). A new upload of a kind
 * replaces the earlier one, even a rejected one.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who uploads (needs settings: edit).
 * @param storeId - The store.
 * @param input - The document's kind, name and size.
 * @returns The record and the form.
 * @throws VerificationError `VALIDATION`, `LOCKED`, `INVALID_STATE` (an approved document),
 *   `FORBIDDEN`, `ARCHIVED`.
 */
export async function requestVerificationDocumentUpload(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  input: VerificationDocumentInput,
): Promise<VerificationDocumentUpload> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  const document = parseVerificationDocument(input);
  const { row, previousKey } = await runInTenantContext(client, scope.context, async (tx) => {
    await requireEditableVerification(tx, storeId);
    const [earlier] = await tx
      .select()
      .from(verificationDocuments)
      .where(eq(verificationDocuments.kind, document.kind));
    if (earlier?.status === 'approved') throw new VerificationError('INVALID_STATE');
    const values = {
      fileName: document.fileName,
      contentType: 'application/octet-stream',
      byteSize: document.byteSize,
      storageKey: `stores/${storeId}/verification/${document.kind}-${randomUUID()}`,
      status: 'uploading' as const,
      rejectionReason: null,
      uploadedAt: null,
      reviewedAt: null,
    };
    const [saved] = earlier
      ? await tx
          .update(verificationDocuments)
          .set(values)
          .where(eq(verificationDocuments.id, earlier.id))
          .returning()
      : await tx
          .insert(verificationDocuments)
          .values({ storeId, kind: document.kind, ...values })
          .returning();
    if (!saved) throw new Error('The document was not recorded.');
    return { row: saved, previousKey: earlier?.storageKey ?? null };
  });
  if (previousKey) await storage.deleteObject(previousKey);
  const form = await storage.createUploadForm({
    key: row.storageKey,
    contentType: 'application/octet-stream',
    maxBytes: VERIFICATION_LIMITS.documentMaxBytes,
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  });
  return { document: describeVerificationDocument(row), form };
}

/**
 * Confirms an uploaded document: its real type from its first bytes (PDF, JPEG or PNG) and
 * its size from storage. A refused file is deleted. A replaced document of a verification
 * that needed action sends it back to review once nothing else is rejected (screen 157).
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who uploaded (needs settings: edit).
 * @param storeId - The store.
 * @param kind - The document's kind.
 * @returns The document.
 * @throws VerificationError `NOT_FOUND`, `INVALID_FILE`, `INVALID_STATE` (not uploading),
 *   `LOCKED`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function confirmVerificationDocument(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  kind: DocumentKind,
): Promise<VerificationDocumentRecord> {
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  const document = await runInTenantContext(client, scope.context, async (tx) => {
    await requireEditableVerification(tx, storeId);
    const [row] = await tx
      .select()
      .from(verificationDocuments)
      .where(eq(verificationDocuments.kind, kind));
    if (!row) throw new VerificationError('NOT_FOUND');
    if (row.status !== 'uploading') throw new VerificationError('INVALID_STATE');
    return row;
  });
  const stored = await storage.readObjectInfo(document.storageKey);
  if (!stored) throw new VerificationError('NOT_FOUND');
  const contentType = detectDocumentType(await storage.readObjectStart(document.storageKey, 16));
  if (!contentType || stored.byteSize > VERIFICATION_LIMITS.documentMaxBytes) {
    await storage.deleteObject(document.storageKey);
    throw new VerificationError('INVALID_FILE');
  }
  return runInTenantContext(client, scope.context, async (tx) => {
    const [confirmed] = await tx
      .update(verificationDocuments)
      .set({ status: 'uploaded', contentType, byteSize: stored.byteSize, uploadedAt: new Date() })
      .where(eq(verificationDocuments.id, document.id))
      .returning();
    if (!confirmed) throw new VerificationError('NOT_FOUND');
    const row = await ensureVerificationRow(tx, storeId);
    const documents = await tx.select().from(verificationDocuments);
    if (row.status === 'actionNeeded' && documents.every((item) => item.status !== 'rejected')) {
      await tx
        .update(storeVerifications)
        .set({ status: 'submitted', submittedAt: new Date(), updatedAt: new Date() })
        .where(eq(storeVerifications.id, row.id));
    }
    return describeVerificationDocument(confirmed);
  });
}

/**
 * Sends the verification for review (screen 155), once nothing is missing.
 *
 * @param client - The database client.
 * @param userId - Who sends it (needs settings: edit).
 * @param storeId - The store.
 * @returns The verification, submitted.
 * @throws VerificationError `INCOMPLETE` naming the first missing item, `LOCKED`, `FORBIDDEN`,
 *   `ARCHIVED`.
 */
export async function submitStoreVerification(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreVerificationRecord> {
  await requireVerificationAccess(client, userId, storeId, 'edit');
  const current = await readStoreVerification(client, userId, storeId);
  if (!EDITABLE_VERIFICATION_STATUSES.includes(current.status)) {
    throw new VerificationError('LOCKED');
  }
  if (current.missing.length > 0) throw new VerificationError('INCOMPLETE', current.missing[0]);
  const scope = await requireVerificationAccess(client, userId, storeId, 'edit');
  await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(storeVerifications)
      .set({
        status: 'submitted',
        submittedAt: new Date(),
        reviewNote: null,
        updatedAt: new Date(),
      })
      .where(eq(storeVerifications.storeId, storeId)),
  );
  return readStoreVerification(client, userId, storeId);
}
