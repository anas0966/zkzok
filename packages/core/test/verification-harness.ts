// The business verification's test helpers (P5-03a), shared by the verification and the
// platform admin tests (P5-04): a company's verification filled step by step against the real
// test database and storage, through `src/testing/verification.ts`.
import { expect } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import {
  TEST_VERIFICATION_BUSINESS,
  TEST_VERIFICATION_PDF,
  saveTestVerification,
  uploadTestVerificationDocument,
} from '../src/testing/verification.ts';
import {
  createSimulatedIdentityVerifier,
  type DocumentKind,
  type VerificationDocumentRecord,
} from '../src/modules/verification/index.ts';
import { storage, uploadWithForm } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

export const verifier = createSimulatedIdentityVerifier(
  'http://127.0.0.1:4320/api/identity-checks',
);
export const PDF = TEST_VERIFICATION_PDF;
export const BUSINESS = TEST_VERIFICATION_BUSINESS;

/** What the shared filler needs, over the test database and storage. */
const deps = {
  database: client,
  storage,
  cipher: createLocalFieldCipher(Buffer.alloc(32, 9)),
  verifier,
  upload: async (
    form: { url: string; fields: Readonly<Record<string, string>> },
    bytes: Uint8Array<ArrayBuffer>,
  ) => (await uploadWithForm(form, bytes, 'application/octet-stream')).ok,
};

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
  const document = await uploadTestVerificationDocument(deps, owner, storeId, kind, bytes);
  expect(document.kind).toBe(kind);
  return document;
}

/**
 * Fills every step of a company's verification in a new store: the business, a verified
 * owner, the four documents and the bank account.
 *
 * @returns The store and its owner.
 */
export async function fillVerification(): Promise<{
  owner: string;
  storeId: string;
  accountId: string;
}> {
  const store = await createCatalogStore();
  await saveTestVerification(deps, store.owner, store.storeId);
  return store;
}
