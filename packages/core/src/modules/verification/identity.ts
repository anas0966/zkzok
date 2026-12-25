/**
 * Identity checks of a business's owners (P5-03, screen 152): a provider takes the photo of
 * the ID and a selfie on the owner's phone and answers with the result. The platform keeps
 * only the check's id and result, never the photos. The provider (Sumsub, when its account
 * and documentation arrive) sits behind this interface; a simulator stands in locally.
 * @module verification
 */
import { randomUUID } from 'node:crypto';

/** What a check starts with. */
export interface IdentityCheckRequest {
  /** Ours, echoed back with the result: `<store id>:<owner id>`. */
  readonly reference: string;
  readonly fullName: string;
  /** ISO 3166-1. */
  readonly nationality: string;
}

/** A started check: the provider's id, and the link the owner opens on a phone. */
export interface IdentityCheckStart {
  readonly checkId: string;
  readonly url: string;
}

/** An identity provider. */
export interface IdentityVerifier {
  /**
   * Starts a check for one person.
   *
   * @param request - Who, with our reference.
   * @returns The check's id and the owner's link.
   */
  startIdentityCheck(request: IdentityCheckRequest): Promise<IdentityCheckStart>;
}

/**
 * Builds a check's reference: the store and the owner, so the result finds its owner.
 *
 * @param storeId - The store.
 * @param ownerId - The owner.
 * @returns `<store id>:<owner id>`.
 * @see parseIdentityCheckReference - the reverse.
 */
export function buildIdentityCheckReference(storeId: string, ownerId: string): string {
  return `${storeId}:${ownerId}`;
}

/**
 * Reads a check's reference back.
 *
 * @param reference - `<store id>:<owner id>`.
 * @returns The store and the owner, or `null` when it is not one of ours.
 * @see buildIdentityCheckReference - the reference.
 */
export function parseIdentityCheckReference(
  reference: string,
): { readonly storeId: string; readonly ownerId: string } | null {
  const match = /^([0-9a-f-]{36}):([0-9a-f-]{36})$/u.exec(reference);
  return match?.[1] && match[2] ? { storeId: match[1], ownerId: match[2] } : null;
}

/**
 * The local simulator: a check's link opens a page of the API where the tester picks the
 * result (no photos, no provider), which arrives as the provider's would.
 *
 * @param baseUrl - Where the simulator's page is served (`<api>/identity-checks`).
 * @returns The simulator.
 */
export function createSimulatedIdentityVerifier(baseUrl: string): IdentityVerifier {
  const base = baseUrl.replace(/\/$/u, '');
  return {
    startIdentityCheck: (request) => {
      const checkId = `sim_${randomUUID()}`;
      const query = new URLSearchParams({ reference: request.reference });
      return Promise.resolve({ checkId, url: `${base}/${checkId}?${query.toString()}` });
    },
  };
}
