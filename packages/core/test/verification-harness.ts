// The business verification's test helpers (P5-03a), shared by the verification and the
// platform admin tests (P5-04): a company's verification filled step by step against the real
// test database and storage.
import { expect } from 'vitest';
import { saveStorePaymentSettings } from '../src/modules/checkout/index.ts';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import {
  applyIdentityCheckResult,
  buildIdentityCheckReference,
  confirmVerificationDocument,
  createSimulatedIdentityVerifier,
  readStoreVerification,
  requestVerificationDocumentUpload,
  saveVerificationBusiness,
  saveVerificationOwner,
  startOwnerIdentityCheck,
  type DocumentKind,
  type VerificationDocumentRecord,
} from '../src/modules/verification/index.ts';
import { storage, uploadWithForm } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

export const verifier = createSimulatedIdentityVerifier(
  'http://127.0.0.1:4320/api/identity-checks',
);
export const PDF = new TextEncoder().encode('%PDF-1.7\n% a verification document\n');
export const BUSINESS = {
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
 * Uploads a document of a kind and confirms it.
 *
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @param kind - The document.
 * @param bytes - Its content.
 * @returns The confirmation.
 */
export async function uploadDocument(
  owner: string,
  storeId: string,
  kind: DocumentKind,
  bytes: Uint8Array<ArrayBuffer> = PDF,
): Promise<VerificationDocumentRecord> {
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
export async function fillVerification(): Promise<{
  owner: string;
  storeId: string;
  accountId: string;
}> {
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
