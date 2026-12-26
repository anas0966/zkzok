/**
 * The platform's side of a business verification for the end-to-end tests (P5-03b): its
 * screens come in P5-04, so the tests take a decision through the review services directly,
 * as the platform's reviewer will.
 * @module admin
 */
import { markVerificationDocument, startVerificationReview } from '@zkzok/core/verification';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';

/**
 * Takes a submitted verification into review and rejects one of its documents with a reason.
 *
 * @param storeId - The store.
 * @param kind - The document.
 * @param reason - What the merchant reads.
 * @returns Resolves once decided.
 * @see markVerificationDocument - the decision.
 */
export async function rejectVerificationDocumentAsReviewer(
  storeId: string,
  kind: 'commercialRegistration' | 'addressProof' | 'articles' | 'bankLetter',
  reason: string,
): Promise<void> {
  const client = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'admin-e2e-review',
  });
  try {
    await startVerificationReview(client, storeId);
    await markVerificationDocument(client, storeId, kind, { approved: false, reason });
  } finally {
    await closeDatabaseClient(client);
  }
}
