/**
 * A filled business verification for tests (P5-03a, P5-04): the business, a verified owner,
 * the four documents of a company, and the bank account, through the services as a merchant
 * would, or marked verified at once for a store that takes cards (P5-05). Shared by the core
 * tests and the end-to-end tests.
 * @module core
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { readFieldCipherConfig, type FieldCipher } from '../field-cipher.ts';
import { addStoreApp, connectApp } from '../modules/apps/index.ts';
import { saveStorePaymentSettings } from '../modules/checkout/index.ts';
import {
  createSimulatedPaymentRegistry,
  type PaymentDependencies,
} from '../modules/payments/index.ts';
import type { MediaStorage, UploadForm } from '../modules/media/index.ts';
import {
  applyIdentityCheckResult,
  buildIdentityCheckReference,
  confirmVerificationDocument,
  readStoreVerification,
  requestVerificationDocumentUpload,
  saveVerificationBusiness,
  saveVerificationOwner,
  startOwnerIdentityCheck,
  storeVerifications,
  type DocumentKind,
  type IdentityVerifier,
  type VerificationDocumentRecord,
} from '../modules/verification/index.ts';

/** A small valid PDF, as the document checks read it. */
export const TEST_VERIFICATION_PDF = new TextEncoder().encode(
  '%PDF-1.7\n% a verification document\n',
);

/** The business a test verification declares. */
export const TEST_VERIFICATION_BUSINESS = {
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

/** What filling a verification needs. */
export interface TestVerificationDependencies {
  readonly database: DatabaseClient;
  readonly storage: MediaStorage;
  readonly cipher: FieldCipher;
  readonly verifier: IdentityVerifier;
  /** Sends bytes with an upload form, as a browser would; resolves to whether it was stored. */
  readonly upload: (form: UploadForm, bytes: Uint8Array<ArrayBuffer>) => Promise<boolean>;
}

/**
 * Uploads one document with its form and confirms it.
 *
 * @param deps - The database, the storage and the uploader.
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @param kind - The document.
 * @param bytes - Its content.
 * @returns The confirmed document.
 * @throws Error when the storage refused the upload.
 * @see requestVerificationDocumentUpload - the form.
 */
export async function uploadTestVerificationDocument(
  deps: Pick<TestVerificationDependencies, 'database' | 'storage' | 'upload'>,
  owner: string,
  storeId: string,
  kind: DocumentKind,
  bytes: Uint8Array<ArrayBuffer> = TEST_VERIFICATION_PDF,
): Promise<VerificationDocumentRecord> {
  const { form } = await requestVerificationDocumentUpload(
    deps.database,
    deps.storage,
    owner,
    storeId,
    { kind, fileName: `${kind}.pdf`, byteSize: bytes.byteLength },
  );
  if (!(await deps.upload(form, bytes))) throw new Error(`The ${kind} upload was refused.`);
  return confirmVerificationDocument(deps.database, deps.storage, owner, storeId, kind);
}

/**
 * Fills every step of a company's verification, ready to submit: the business, a director
 * whose identity check passed, the four documents, and the bank account.
 *
 * @param deps - The database, the storage, the cipher, the identity verifier and the uploader.
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @returns Resolves once filled.
 * @see submitStoreVerification - sending it.
 */
export async function saveTestVerification(
  deps: TestVerificationDependencies,
  owner: string,
  storeId: string,
): Promise<void> {
  const { database } = deps;
  await saveVerificationBusiness(database, owner, storeId, TEST_VERIFICATION_BUSINESS);
  const director = await saveVerificationOwner(database, owner, storeId, null, {
    fullName: 'Ahmad Odeh',
    role: 'director',
    ownershipPercent: 100,
    nationality: 'JO',
  });
  await startOwnerIdentityCheck(database, deps.verifier, owner, storeId, director.id);
  const checked = (await readStoreVerification(database, owner, storeId)).owners[0];
  await applyIdentityCheckResult(database, {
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
    await uploadTestVerificationDocument(deps, owner, storeId, kind);
  }
  await saveStorePaymentSettings(deps, owner, storeId, {
    bankTransfer: {
      enabled: true,
      bankName: 'Arab Bank PLC',
      accountHolder: TEST_VERIFICATION_BUSINESS.legalName,
      iban: 'JO94 CBJO 0010 0000 0000 0131 0003 02',
    },
  });
}

/**
 * Marks a store's business verified at once, as the platform's review would (P5-04): for tests
 * that need a store taking cards (P5-05), not the verification itself.
 *
 * @param database - The database client.
 * @param storeId - The store.
 * @returns Resolves once verified.
 * @see saveTestVerification - the whole verification, as a merchant fills it.
 */
export async function markTestStoreVerified(
  database: DatabaseClient,
  storeId: string,
): Promise<void> {
  await runInTenantContext(database, { storeId }, (tx) =>
    tx
      .insert(storeVerifications)
      .values({ storeId, status: 'verified', verifiedAt: new Date() })
      .onConflictDoUpdate({
        target: storeVerifications.storeId,
        set: { status: 'verified', verifiedAt: new Date() },
      }),
  );
}

/**
 * The payments' dependencies browser tests connect apps with: the payment simulator's
 * connectors and the API's own cipher (`FIELD_ENCRYPTION_KEY`), so the API opens the keys.
 *
 * @param database - The database client.
 * @param environment - Usually `process.env`.
 * @returns The dependencies.
 * @see enableTestCardPayments - their use.
 */
export function createTestPaymentDependencies(
  database: DatabaseClient,
  environment: Readonly<Record<string, string | undefined>>,
): PaymentDependencies {
  return {
    database,
    cipher: readFieldCipherConfig(environment),
    webhookBaseUrl: 'http://127.0.0.1:3000',
    apps: createSimulatedPaymentRegistry({
      apiUrl: 'http://127.0.0.1:3000/payment-simulator',
      publicUrl: 'http://127.0.0.1:3000/payment-simulator',
      apiKey: 'unused',
      webhookSecret: 'unused',
    }),
  };
}

/** The keys tests connect Stripe with: the payment simulator's test keys (P5-06). */
export const TEST_PAYMENT_KEYS = {
  publishableKey: 'pk_test_sim_zkzoktest01',
  secretKey: 'sk_test_sim_zkzoktest01',
} as const;

/**
 * Lets a store take cards in tests (P5-05, P5-06): verified at once, with Stripe installed
 * and connected with test keys (the payment simulator stands in for it while
 * `PAYMENT_SIMULATOR` is on).
 *
 * @param payments - The payments' dependencies (the simulator's or a test's connectors).
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @returns Resolves once the store takes cards.
 * @see markTestStoreVerified - the verification.
 * @see connectApp - the connection.
 */
export async function enableTestCardPayments(
  payments: PaymentDependencies,
  owner: string,
  storeId: string,
): Promise<void> {
  await markTestStoreVerified(payments.database, storeId);
  await addStoreApp(payments.database, owner, storeId, 'stripe', 'free');
  await connectApp({ ...payments, connectors: payments.apps }, owner, storeId, 'stripe', {
    mode: 'test',
    credentials: TEST_PAYMENT_KEYS,
  });
}
