// The business verification against the real test database and storage
// (docs/tasks/P5-03-business-verification.md, P5-03a): the steps saved and resumed; owners up
// to 100%; identity checks through the simulator; documents checked by their bytes in private
// storage; the submission refused while anything is missing; the review (a rejected document,
// its new copy, verification); settings editors only; each store its own.
import { describe, expect, it } from 'vitest';
import { saveStorePaymentSettings } from '../src/modules/checkout/index.ts';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import {
  VerificationError,
  applyIdentityCheckResult,
  approveStoreVerification,
  buildIdentityCheckReference,
  confirmVerificationDocument,
  createSimulatedIdentityVerifier,
  deleteVerificationOwner,
  readStoreVerification,
  rejectStoreVerification,
  requestVerificationDocumentUpload,
  markVerificationDocument,
  saveVerificationBusiness,
  saveVerificationOwner,
  startOwnerIdentityCheck,
  startVerificationReview,
  submitStoreVerification,
  type DocumentKind,
} from '../src/modules/verification/index.ts';
import { storage, uploadWithForm } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const verifier = createSimulatedIdentityVerifier('http://127.0.0.1:4320/api/identity-checks');
const PDF = new TextEncoder().encode('%PDF-1.7\n% a verification document\n');
const BUSINESS = {
  businessType: 'company',
  country: 'JO',
  legalName: 'Urban Threads Trading LLC',
  registrationNumber: '200145873',
  taxNumber: '18829301',
  industry: 'Fashion',
  monthlySales: 'from5kTo25k',
  registeredAddress: 'Rainbow St 12, Amman 11181',
  incorporatedOn: '2023-03-14',
} as const;

/**
 * Runs a call and returns the refusal's code and field.
 *
 * @param work - The call.
 * @returns The code and field.
 */
async function catchVerificationError(
  work: Promise<unknown>,
): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof VerificationError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a VerificationError');
}

/**
 * Uploads a document of a kind and confirms it.
 *
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @param kind - The document.
 * @param bytes - Its content.
 * @returns The confirmation.
 */
async function uploadDocument(
  owner: string,
  storeId: string,
  kind: DocumentKind,
  bytes: Uint8Array<ArrayBuffer> = PDF,
) {
  const upload = await requestVerificationDocumentUpload(client, storage, owner, storeId, {
    kind,
    fileName: `${kind}.pdf`,
    byteSize: bytes.byteLength,
  });
  const sent = await uploadWithForm(upload.form, bytes, 'application/octet-stream');
  expect(sent.ok).toBe(true);
  return confirmVerificationDocument(client, storage, owner, storeId, kind);
}

/**
 * Fills every step of a company's verification: the business, a verified owner, the four
 * documents and the bank account.
 *
 * @returns The store and its owner.
 */
async function fillVerification() {
  const store = await createCatalogStore();
  const { owner, storeId } = store;
  await saveVerificationBusiness(client, owner, storeId, BUSINESS);
  const director = await saveVerificationOwner(client, owner, storeId, null, {
    fullName: 'Ahmad Odeh',
    role: 'director',
    ownershipPercent: 100,
    nationality: 'JO',
  });
  await startOwnerIdentityCheck(client, verifier, owner, storeId, director.id);
  const checked = (await readStoreVerification(client, owner, storeId)).owners[0];
  await applyIdentityCheckResult(client, {
    reference: buildIdentityCheckReference(storeId, director.id),
    checkId: checked?.identityCheckId ?? '',
    status: 'verified',
  });
  for (const kind of [
    'commercialRegistration',
    'addressProof',
    'articles',
    'bankLetter',
  ] as const) {
    await uploadDocument(owner, storeId, kind);
  }
  await saveStorePaymentSettings(
    { database: client, cipher: createLocalFieldCipher(Buffer.alloc(32, 9)) },
    owner,
    storeId,
    {
      bankTransfer: {
        enabled: true,
        bankName: 'Arab Bank PLC',
        accountHolder: BUSINESS.legalName,
        iban: 'JO94 CBJO 0010 0000 0000 0131 0003 02',
      },
    },
  );
  return store;
}

describe('the verification’s steps', () => {
  it('saves the business and the owners, and keeps the shares at 100% at most', async () => {
    const { owner, storeId } = await createCatalogStore();
    const empty = await readStoreVerification(client, owner, storeId);
    expect(empty).toMatchObject({ status: 'draft', hasBankAccount: false });
    expect(empty.missing).toEqual([
      'business',
      'owners',
      'documents.commercialRegistration',
      'documents.addressProof',
      'documents.articles',
      'documents.bankLetter',
      'bank',
    ]);
    expect(
      await catchVerificationError(
        saveVerificationBusiness(client, owner, storeId, { ...BUSINESS, country: 'XX' }),
      ),
    ).toEqual(['VALIDATION', 'country']);
    // Incorporated in the past, at a registered address.
    expect(
      await catchVerificationError(
        saveVerificationBusiness(client, owner, storeId, {
          ...BUSINESS,
          incorporatedOn: '2999-01-01',
        }),
      ),
    ).toEqual(['VALIDATION', 'incorporatedOn']);
    expect(
      await catchVerificationError(
        saveVerificationBusiness(client, owner, storeId, { ...BUSINESS, registeredAddress: ' ' }),
      ),
    ).toEqual(['VALIDATION', 'registeredAddress']);
    const saved = await saveVerificationBusiness(client, owner, storeId, BUSINESS);
    expect(saved.business).toMatchObject({
      legalName: BUSINESS.legalName,
      country: 'JO',
      registeredAddress: BUSINESS.registeredAddress,
      incorporatedOn: '2023-03-14',
    });

    const director = await saveVerificationOwner(client, owner, storeId, null, {
      fullName: 'Ahmad Odeh',
      role: 'director',
      ownershipPercent: 60,
      nationality: 'JO',
    });
    // A shareholder owns 25% or more; together no more than 100%.
    expect(
      await catchVerificationError(
        saveVerificationOwner(client, owner, storeId, null, {
          fullName: 'Rana Odeh',
          role: 'shareholder',
          ownershipPercent: 10,
          nationality: 'JO',
        }),
      ),
    ).toEqual(['VALIDATION', 'ownershipPercent']);
    expect(
      await catchVerificationError(
        saveVerificationOwner(client, owner, storeId, null, {
          fullName: 'Rana Odeh',
          role: 'shareholder',
          ownershipPercent: 50,
          nationality: 'JO',
        }),
      ),
    ).toEqual(['VALIDATION', 'ownershipPercent']);
    const rana = await saveVerificationOwner(client, owner, storeId, null, {
      fullName: 'Rana Odeh',
      role: 'shareholder',
      ownershipPercent: 40,
      nationality: 'JO',
    });
    expect((await readStoreVerification(client, owner, storeId)).owners).toHaveLength(2);
    await deleteVerificationOwner(client, owner, storeId, rana.id);
    expect(
      (await readStoreVerification(client, owner, storeId)).owners.map((row) => row.id),
    ).toEqual([director.id]);
  });

  it('checks identity through the provider, a new name starting again', async () => {
    const { owner, storeId } = await createCatalogStore();
    const director = await saveVerificationOwner(client, owner, storeId, null, {
      fullName: 'Ahmad Odeh',
      role: 'director',
      ownershipPercent: 100,
      nationality: 'JO',
    });
    const url = await startOwnerIdentityCheck(client, verifier, owner, storeId, director.id);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:4320\/api\/identity-checks\/sim_/u);
    const pending = (await readStoreVerification(client, owner, storeId)).owners[0];
    expect(pending?.identityStatus).toBe('pending');
    const reference = buildIdentityCheckReference(storeId, director.id);
    // A check that is not the owner's current one is ignored.
    expect(
      await applyIdentityCheckResult(client, {
        reference,
        checkId: 'sim_other',
        status: 'verified',
      }),
    ).toBe(false);
    expect(
      await applyIdentityCheckResult(client, {
        reference,
        checkId: pending?.identityCheckId ?? '',
        status: 'verified',
      }),
    ).toBe(true);
    expect((await readStoreVerification(client, owner, storeId)).owners[0]?.identityStatus).toBe(
      'verified',
    );
    await saveVerificationOwner(client, owner, storeId, director.id, {
      fullName: 'Ahmad Khaled Odeh',
      role: 'director',
      ownershipPercent: 100,
      nationality: 'JO',
    });
    expect((await readStoreVerification(client, owner, storeId)).owners[0]?.identityStatus).toBe(
      'notStarted',
    );
  });

  it('keeps a document only when its bytes are a PDF, JPEG or PNG', async () => {
    const { owner, storeId } = await createCatalogStore();
    const confirmed = await uploadDocument(owner, storeId, 'commercialRegistration');
    expect(confirmed).toMatchObject({ status: 'uploaded', fileName: 'commercialRegistration.pdf' });
    expect(
      await catchVerificationError(
        uploadDocument(
          owner,
          storeId,
          'addressProof',
          new TextEncoder().encode('<html>not a document</html>'),
        ),
      ),
    ).toEqual(['INVALID_FILE', undefined]);
    expect(
      await catchVerificationError(
        requestVerificationDocumentUpload(client, storage, owner, storeId, {
          kind: 'articles',
          fileName: 'big.pdf',
          byteSize: 10_000_001,
        }),
      ),
    ).toEqual(['VALIDATION', 'byteSize']);
  });
});

describe('the submission and its review', () => {
  it('refuses an incomplete submission, then goes through review to verified', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await catchVerificationError(submitStoreVerification(client, owner, storeId))).toEqual([
      'INCOMPLETE',
      'business',
    ]);

    const filled = await fillVerification();
    const submitted = await submitStoreVerification(client, filled.owner, filled.storeId);
    expect(submitted).toMatchObject({ status: 'submitted', missing: [] });
    // Sent: the steps are locked.
    expect(
      await catchVerificationError(
        saveVerificationBusiness(client, filled.owner, filled.storeId, BUSINESS),
      ),
    ).toEqual(['LOCKED', undefined]);

    await startVerificationReview(client, filled.storeId);
    await markVerificationDocument(client, filled.storeId, 'articles', {
      approved: false,
      reason: 'The text is blurry and the bottom corners are cut off.',
    });
    const needed = await readStoreVerification(client, filled.owner, filled.storeId);
    expect(needed.status).toBe('actionNeeded');
    expect(needed.documents.find((document) => document.kind === 'articles')).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The text is blurry and the bottom corners are cut off.',
    });
    // A new copy sends it back to review on its own.
    await uploadDocument(filled.owner, filled.storeId, 'articles');
    expect((await readStoreVerification(client, filled.owner, filled.storeId)).status).toBe(
      'submitted',
    );

    await startVerificationReview(client, filled.storeId);
    for (const kind of ['commercialRegistration', 'addressProof', 'bankLetter'] as const) {
      await markVerificationDocument(client, filled.storeId, kind, { approved: true });
    }
    expect(await catchVerificationError(approveStoreVerification(client, filled.storeId))).toEqual([
      'INCOMPLETE',
      'documents.articles',
    ]);
    await markVerificationDocument(client, filled.storeId, 'articles', { approved: true });
    const now = new Date('2026-12-07T10:00:00Z');
    await approveStoreVerification(client, filled.storeId, now);
    const verified = await readStoreVerification(client, filled.owner, filled.storeId);
    expect(verified).toMatchObject({
      status: 'verified',
      verifiedAt: now,
      recheckDueAt: new Date('2027-12-07T10:00:00Z'),
    });
  });

  it('can reject a verification with its reason', async () => {
    const { owner, storeId } = await fillVerification();
    await submitStoreVerification(client, owner, storeId);
    await startVerificationReview(client, storeId);
    expect(await catchVerificationError(rejectStoreVerification(client, storeId, ' '))).toEqual([
      'VALIDATION',
      'reason',
    ]);
    await rejectStoreVerification(client, storeId, 'The business is not allowed on the platform.');
    expect(await readStoreVerification(client, owner, storeId)).toMatchObject({
      status: 'rejected',
      reviewNote: 'The business is not allowed on the platform.',
    });
  });
});

describe('access', () => {
  it('lets settings viewers read, editors change, and keeps each store’s apart', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    await saveVerificationBusiness(client, owner, storeId, BUSINESS);
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect((await readStoreVerification(client, manager, storeId)).business.legalName).toBe(
      BUSINESS.legalName,
    );
    expect(
      await catchVerificationError(saveVerificationBusiness(client, manager, storeId, BUSINESS)),
    ).toEqual(['FORBIDDEN', undefined]);
    const other = await createCatalogStore();
    expect(
      await catchVerificationError(readStoreVerification(client, other.owner, storeId)),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(
      (await readStoreVerification(client, other.owner, other.storeId)).business.legalName,
    ).toBeNull();
  });
});
