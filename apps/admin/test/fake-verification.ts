// The store's business verification in memory for the admin's jsdom tests (P5-03b): each
// test sets its state; a document's replacement goes through the signed upload and the
// confirmation as the API does, and a verification that needed action goes back to review
// once nothing is rejected.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A fake document. */
interface FakeDocument {
  id: string;
  kind: string;
  fileName: string;
  byteSize: number;
  status: string;
  rejectionReason: string | null;
  uploadedAt: string | null;
}

/**
 * Builds the verification of a store that has not started it.
 *
 * @returns The draft.
 */
function buildDraftVerification() {
  return {
    status: 'draft',
    businessType: null as string | null,
    country: null as string | null,
    legalName: null as string | null,
    registrationNumber: null as string | null,
    taxNumber: null as string | null,
    industry: null as string | null,
    monthlySales: null as string | null,
    registeredAddress: null as string | null,
    incorporatedOn: null as string | null,
    owners: [] as Record<string, unknown>[],
    documents: [] as FakeDocument[],
    hasBankAccount: false,
    missing: [
      'business',
      'owners',
      'documents.commercialRegistration',
      'documents.addressProof',
      'documents.articles',
      'documents.bankLetter',
      'bank',
    ],
    reviewNote: null as string | null,
    submittedAt: null as string | null,
    verifiedAt: null as string | null,
    recheckDueAt: null as string | null,
  };
}

/** The fake's state. */
export const fakeVerification = {
  record: buildDraftVerification(),
  usage: { ordersThisMonth: 38, limit: 50 as number | null },
  /** The kinds whose upload was confirmed, in order. */
  confirmed: [] as string[],
  /** Refuses the next confirmation with this code (e.g. `INVALID_FILE`). */
  refuseConfirmation: null as string | null,
};

/**
 * Puts the verification back to a draft, 38 of 50 orders this month.
 */
export function resetFakeVerification(): void {
  fakeVerification.record = buildDraftVerification();
  fakeVerification.usage = { ordersThisMonth: 38, limit: 50 };
  fakeVerification.confirmed = [];
  fakeVerification.refuseConfirmation = null;
}

/**
 * Builds a fake document.
 *
 * @param kind - Its kind.
 * @param status - Its state.
 * @param rejectionReason - The reviewer's reason, for a rejected one.
 * @returns The document.
 */
export function buildFakeDocument(
  kind: string,
  status = 'uploaded',
  rejectionReason: string | null = null,
): FakeDocument {
  return {
    id: `doc-${kind}`,
    kind,
    fileName: `${kind}.pdf`,
    byteSize: 120_000,
    status,
    rejectionReason,
    uploadedAt: '2026-12-06T10:42:00.000Z',
  };
}

/**
 * Answers the verification operations against the fake.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerVerificationGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const { record } = fakeVerification;
  if (query.includes('query StoreVerification')) {
    return buildGraphqlReply({ storeVerification: record });
  }
  if (query.includes('query StoreOrderUsage')) {
    return buildGraphqlReply({ storeOrderUsage: fakeVerification.usage });
  }
  if (query.includes('mutation RequestVerificationDocumentUpload')) {
    return buildGraphqlReply({
      requestVerificationDocumentUpload: {
        url: 'https://storage.test/upload',
        fields: [{ name: 'key', value: 'stores/store-done/verification/x' }],
      },
    });
  }
  if (query.includes('mutation SaveVerificationBusiness')) {
    const input = variables['input'] as Record<string, unknown>;
    if (input['legalName'] === 'refused') return buildGraphqlRefusal('VALIDATION', 'legalName');
    Object.assign(record, input);
    record.missing = record.missing.filter((item) => item !== 'business');
    return buildGraphqlReply({ saveVerificationBusiness: record });
  }
  if (query.includes('mutation SaveVerificationOwner')) {
    const input = variables['input'] as Record<string, unknown>;
    const ownerId = variables['ownerId'] as string | null;
    const others = record.owners.filter((owner) => owner['id'] !== ownerId);
    const total =
      others.reduce((sum, owner) => sum + Number(owner['ownershipPercent']), 0) +
      Number(input['ownershipPercent']);
    if (total > 100) return buildGraphqlRefusal('VALIDATION', 'ownershipPercent');
    const id = ownerId ?? `owner-${String(record.owners.length + 1)}`;
    record.owners = [...others, { id, ...input, identityStatus: 'notStarted' }];
    record.missing = record.missing.filter((item) => item !== 'owners');
    return buildGraphqlReply({ saveVerificationOwner: { id } });
  }
  if (query.includes('mutation DeleteVerificationOwner')) {
    record.owners = record.owners.filter((owner) => owner['id'] !== variables['ownerId']);
    return buildGraphqlReply({ deleteVerificationOwner: variables['ownerId'] });
  }
  if (query.includes('mutation StartOwnerIdentityCheck')) {
    const owner = record.owners.find((row) => row['id'] === variables['ownerId']);
    if (owner) owner['identityStatus'] = 'pending';
    return buildGraphqlReply({
      startOwnerIdentityCheck: `http://localhost:4320/api/identity-checks/sim_${String(variables['ownerId'])}?reference=x`,
    });
  }
  if (query.includes('mutation SubmitStoreVerification')) {
    if (record.missing.length > 0) return buildGraphqlRefusal('INCOMPLETE', record.missing[0]);
    record.status = 'submitted';
    record.submittedAt = '2026-12-25T10:00:00.000Z';
    return buildGraphqlReply({ submitStoreVerification: record });
  }
  if (query.includes('mutation ConfirmVerificationDocument')) {
    const kind = String(variables['kind']);
    if (fakeVerification.refuseConfirmation) {
      return buildGraphqlRefusal(fakeVerification.refuseConfirmation);
    }
    fakeVerification.confirmed.push(kind);
    record.documents = [
      ...record.documents.filter((document) => document.kind !== kind),
      buildFakeDocument(kind),
    ];
    record.missing = record.missing.filter((item) => item !== `documents.${kind}`);
    if (
      record.status === 'actionNeeded' &&
      record.documents.every((document) => document.status !== 'rejected')
    ) {
      record.status = 'submitted';
    }
    return buildGraphqlReply({
      confirmVerificationDocument: { id: `doc-${kind}`, status: 'uploaded' },
    });
  }
  return null;
}
