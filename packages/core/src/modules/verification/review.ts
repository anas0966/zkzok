/**
 * The platform's side of the business verification (P5-03; its queue and screens in P5-04):
 * taking a submission into review, deciding on each document, asking for a fix, verifying or
 * rejecting the store, and the identity provider's results. Not exposed to merchants. Also
 * what other modules ask of a verification: whether the store is verified, and its monthly
 * order limit.
 * @module verification
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { readShopperPaymentSettings, type PaymentSettingsDependencies } from '../checkout/index.ts';
import type { MediaStorage } from '../media/index.ts';
import type { DocumentKind, IdentityStatus } from './catalog.ts';
import { VerificationError } from './errors.ts';
import { parseIdentityCheckReference } from './identity.ts';
import {
  listRequiredDocuments,
  readMonthlyOrderLimit,
  readVerificationRecheckDate,
} from './rules.ts';
import { storeVerifications, verificationDocuments, verificationOwners } from './schema.ts';
import { readVerificationRecord, type StoreVerificationRecord } from './service.ts';

type VerificationRow = typeof storeVerifications.$inferSelect;

/**
 * Reads a store's verification in a review.
 *
 * @param tx - The store's transaction.
 * @returns The row.
 * @throws VerificationError `NOT_FOUND` when the store never started one.
 */
async function requireReviewedVerification(tx: TenantTransaction): Promise<VerificationRow> {
  const [row] = await tx.select().from(storeVerifications);
  if (!row) throw new VerificationError('NOT_FOUND');
  return row;
}

/**
 * Sets the verification's state.
 *
 * @param tx - The store's transaction.
 * @param row - The verification.
 * @param change - The new state and its dates.
 * @returns Resolves once saved.
 */
async function updateVerificationState(
  tx: TenantTransaction,
  row: VerificationRow,
  change: Partial<typeof storeVerifications.$inferInsert>,
): Promise<void> {
  await tx
    .update(storeVerifications)
    .set({ ...change, updatedAt: new Date() })
    .where(eq(storeVerifications.id, row.id));
}

/**
 * Takes a submitted verification into review (screen 156: "Manual review").
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns Resolves once in review.
 * @throws VerificationError `NOT_FOUND`, `INVALID_STATE` (not submitted).
 */
export async function startVerificationReview(
  client: DatabaseClient,
  storeId: string,
): Promise<void> {
  await runInTenantContext(client, { storeId }, async (tx) => {
    const row = await requireReviewedVerification(tx);
    if (row.status !== 'submitted') throw new VerificationError('INVALID_STATE');
    await updateVerificationState(tx, row, { status: 'inReview' });
  });
}

/**
 * Decides on one document: approved, or rejected with the reason the merchant reads (screen
 * 157). A rejection asks the merchant for a new copy.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param kind - The document.
 * @param decision - Approved, or rejected with its reason.
 * @returns Resolves once decided.
 * @throws VerificationError `NOT_FOUND`, `INVALID_STATE` (not in review, or not uploaded),
 *   `VALIDATION` on `reason` (a rejection without one).
 */
export async function markVerificationDocument(
  client: DatabaseClient,
  storeId: string,
  kind: DocumentKind,
  decision: { readonly approved: true } | { readonly approved: false; readonly reason: string },
): Promise<void> {
  if (!decision.approved && !decision.reason.trim()) {
    throw new VerificationError('VALIDATION', 'reason');
  }
  await runInTenantContext(client, { storeId }, async (tx) => {
    const row = await requireReviewedVerification(tx);
    if (row.status !== 'inReview') throw new VerificationError('INVALID_STATE');
    const [document] = await tx
      .select()
      .from(verificationDocuments)
      .where(eq(verificationDocuments.kind, kind));
    if (!document) throw new VerificationError('NOT_FOUND');
    if (document.status !== 'uploaded' && document.status !== 'approved') {
      throw new VerificationError('INVALID_STATE');
    }
    await tx
      .update(verificationDocuments)
      .set({
        status: decision.approved ? 'approved' : 'rejected',
        rejectionReason: decision.approved ? null : decision.reason.trim(),
        reviewedAt: new Date(),
      })
      .where(eq(verificationDocuments.id, document.id));
    if (!decision.approved) await updateVerificationState(tx, row, { status: 'actionNeeded' });
  });
}

/**
 * Verifies the store once every required document is approved and every owner's identity is
 * verified (screen 158): payment apps unlock and the order limit lifts. Checked again in 12
 * months.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param now - The moment.
 * @returns Resolves once verified.
 * @throws VerificationError `NOT_FOUND`, `INVALID_STATE` (not in review), `INCOMPLETE`
 *   naming the first document or `identity` not yet approved.
 */
export async function approveStoreVerification(
  client: DatabaseClient,
  storeId: string,
  now: Date = new Date(),
): Promise<void> {
  await runInTenantContext(client, { storeId }, async (tx) => {
    const row = await requireReviewedVerification(tx);
    if (row.status !== 'inReview') throw new VerificationError('INVALID_STATE');
    const documents = await tx.select().from(verificationDocuments);
    const owners = await tx.select().from(verificationOwners);
    const pending = listRequiredDocuments(row.businessType ?? 'company').find(
      (kind) => documents.find((document) => document.kind === kind)?.status !== 'approved',
    );
    if (pending) throw new VerificationError('INCOMPLETE', `documents.${pending}`);
    if (owners.length === 0 || owners.some((owner) => owner.identityStatus !== 'verified')) {
      throw new VerificationError('INCOMPLETE', 'identity');
    }
    await updateVerificationState(tx, row, {
      status: 'verified',
      verifiedAt: now,
      recheckDueAt: readVerificationRecheckDate(now),
      reviewNote: null,
    });
  });
}

/**
 * Rejects the store's verification with its reason (the platform does not verify this
 * business). The order limit stays.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param reason - What the merchant reads.
 * @returns Resolves once rejected.
 * @throws VerificationError `NOT_FOUND`, `INVALID_STATE` (not in review), `VALIDATION`.
 */
export async function rejectStoreVerification(
  client: DatabaseClient,
  storeId: string,
  reason: string,
): Promise<void> {
  if (!reason.trim()) throw new VerificationError('VALIDATION', 'reason');
  await runInTenantContext(client, { storeId }, async (tx) => {
    const row = await requireReviewedVerification(tx);
    if (row.status !== 'inReview') throw new VerificationError('INVALID_STATE');
    await updateVerificationState(tx, row, { status: 'rejected', reviewNote: reason.trim() });
  });
}

/**
 * Records an identity provider's result for an owner (its webhook, or the simulator). A
 * failure during review asks the merchant for action.
 *
 * @param client - The database client.
 * @param result - Our reference, the provider's check id, and the result.
 * @param result.reference - `<store id>:<owner id>`.
 * @param result.checkId - The check.
 * @param result.status - Verified or failed.
 * @returns Whether an owner took the result (an unknown or stale check is ignored).
 */
export async function applyIdentityCheckResult(
  client: DatabaseClient,
  result: {
    readonly reference: string;
    readonly checkId: string;
    readonly status: Extract<IdentityStatus, 'verified' | 'failed'>;
  },
): Promise<boolean> {
  const target = parseIdentityCheckReference(result.reference);
  if (!target) return false;
  return runInTenantContext(client, { storeId: target.storeId }, async (tx) => {
    const [owner] = await tx
      .select()
      .from(verificationOwners)
      .where(eq(verificationOwners.id, target.ownerId));
    // Only the owner's current check counts: a later change of name starts another.
    if (owner?.identityCheckId !== result.checkId) return false;
    await tx
      .update(verificationOwners)
      .set({ identityStatus: result.status })
      .where(eq(verificationOwners.id, owner.id));
    const [row] = await tx.select().from(storeVerifications);
    if (
      result.status === 'failed' &&
      row &&
      (row.status === 'submitted' || row.status === 'inReview')
    ) {
      await updateVerificationState(tx, row, { status: 'actionNeeded' });
    }
    return true;
  });
}

/**
 * Tells whether the store is verified, in a transaction of the store (payment apps, P5-02).
 *
 * @param tx - The store's transaction.
 * @returns True once verified.
 */
export async function isStoreVerified(tx: TenantTransaction): Promise<boolean> {
  const [row] = await tx.select({ status: storeVerifications.status }).from(storeVerifications);
  return row?.status === 'verified';
}

/**
 * Reads the monthly order limit that applies to the store now, in its transaction (the
 * checkout's order, P5-03).
 *
 * @param tx - The store's transaction.
 * @param now - The moment.
 * @returns The limit, or `null` for none.
 * @see readMonthlyOrderLimit - the rule.
 */
export async function readStoreOrderLimit(
  tx: TenantTransaction,
  now: Date,
): Promise<number | null> {
  const [row] = await tx
    .select({
      status: storeVerifications.status,
      orderLimitStartsAt: storeVerifications.orderLimitStartsAt,
    })
    .from(storeVerifications);
  return readMonthlyOrderLimit(row ?? null, now);
}

/** How long a document link of the review works (ADR-0029). */
export const REVIEW_LINK_TTL_SECONDS = 300;

/** A verification as the platform reviews it: the bank account shown masked. */
export interface VerificationReviewRecord extends StoreVerificationRecord {
  readonly bankAccount: { readonly bankName: string | null; readonly ibanMasked: string } | null;
}

/**
 * Reads a store's verification for the platform's review (127b): no merchant permission, the
 * store's own context; the IBAN stays masked.
 *
 * @param deps - The database and the field cipher.
 * @param storeId - The store.
 * @returns The verification, its bank account and what it lacks.
 * @see readStoreVerification - the merchant's read.
 */
export async function readVerificationForReview(
  deps: PaymentSettingsDependencies,
  storeId: string,
): Promise<VerificationReviewRecord> {
  const { bankTransfer } = await readShopperPaymentSettings(deps, storeId);
  const hasBankAccount = Boolean(bankTransfer.ibanMasked && bankTransfer.accountHolder);
  const record = await readVerificationRecord(deps.database, { storeId }, storeId, hasBankAccount);
  return {
    ...record,
    bankAccount: bankTransfer.ibanMasked
      ? { bankName: bankTransfer.bankName, ibanMasked: bankTransfer.ibanMasked }
      : null,
  };
}

/**
 * Signs a five-minute link to one uploaded document, for the reviewer (127b). The caller logs
 * each view.
 *
 * @param client - The database client.
 * @param storage - Where the documents are kept.
 * @param storeId - The store.
 * @param kind - The document.
 * @returns The link and the file's name.
 * @throws VerificationError `NOT_FOUND` when no copy was uploaded.
 */
export async function createVerificationDocumentLink(
  client: DatabaseClient,
  storage: MediaStorage,
  storeId: string,
  kind: DocumentKind,
): Promise<{ readonly url: string; readonly fileName: string }> {
  const document = await runInTenantContext(client, { storeId }, async (tx) => {
    const [row] = await tx
      .select()
      .from(verificationDocuments)
      .where(eq(verificationDocuments.kind, kind));
    return row;
  });
  if (!document || document.status === 'uploading') throw new VerificationError('NOT_FOUND');
  const url = await storage.createReadUrl(document.storageKey, REVIEW_LINK_TTL_SECONDS);
  return { url, fileName: document.fileName };
}
