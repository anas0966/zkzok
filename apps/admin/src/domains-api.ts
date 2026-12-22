/**
 * GraphQL operations of the domains screen (Figma 46, P3-08b), typed from the API's schema
 * (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

const DOMAIN_FIELDS = parseGraphql(`
  fragment StoreDomainFields on StoreDomain {
    id hostname status primary sslStatus checkedAt createdAt
    records { purpose type name label value state }
  }
`);

/** A store's own domain as the screen shows it. */
export type StoreDomainRecord = ResultOf<typeof DOMAIN_FIELDS>;

const SENDER_FIELDS = parseGraphql(`
  fragment SenderDomainFields on SenderDomain {
    domain address status checkedAt
    records { purpose type name label value state }
  }
`);

/** Sender email authentication as the card shows it (P4-02c). */
export type SenderDomainRecord = ResultOf<typeof SENDER_FIELDS>;

const VERIFY_STORE_SENDER_DOMAIN = parseGraphql(
  `mutation VerifyStoreSenderDomain($storeId: ID!) {
    verifyStoreSenderDomain(storeId: $storeId) { ...SenderDomainFields }
  }`,
  [SENDER_FIELDS],
);

const STORE_DOMAINS = parseGraphql(
  `query StoreDomains($storeId: ID!) {
    storeDomains(storeId: $storeId) {
      freeHost primaryHost domains { ...StoreDomainFields }
      sender { ...SenderDomainFields }
    }
  }`,
  [DOMAIN_FIELDS, SENDER_FIELDS],
);

/** The store's addresses: its free one, the primary one, and its own domains. */
export type StoreDomainListRecord = ResultOf<typeof STORE_DOMAINS>['storeDomains'];

const ADD_STORE_DOMAIN = parseGraphql(
  `mutation AddStoreDomain($storeId: ID!, $hostname: String!) {
    addStoreDomain(storeId: $storeId, hostname: $hostname) { ...StoreDomainFields }
  }`,
  [DOMAIN_FIELDS],
);

const VERIFY_STORE_DOMAIN = parseGraphql(
  `mutation VerifyStoreDomain($storeId: ID!, $id: ID!) {
    verifyStoreDomain(storeId: $storeId, id: $id) { ...StoreDomainFields }
  }`,
  [DOMAIN_FIELDS],
);

const SET_PRIMARY_STORE_DOMAIN = parseGraphql(`
  mutation SetPrimaryStoreDomain($storeId: ID!, $id: ID) {
    setPrimaryStoreDomain(storeId: $storeId, id: $id) { primaryHost }
  }
`);

const REMOVE_STORE_DOMAIN = parseGraphql(`
  mutation RemoveStoreDomain($storeId: ID!, $id: ID!) {
    removeStoreDomain(storeId: $storeId, id: $id)
  }
`);

/**
 * The query key of the store's domains.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildDomainsQueryKey(storeId: string): unknown[] {
  return ['domains', storeId];
}

/**
 * Reads the store's addresses (46).
 *
 * @param storeId - The store.
 * @returns The free address, the primary one, and the own domains.
 */
export async function requestStoreDomains(storeId: string): Promise<StoreDomainListRecord> {
  return (await requestGraphql(STORE_DOMAINS, { storeId })).storeDomains;
}

/**
 * Adds a domain; the platform checks it at once.
 *
 * @param storeId - The store.
 * @param hostname - The domain as typed.
 * @returns The domain with its records.
 * @throws GraphqlRequestError `VALIDATION` (`hostname.invalid|suffix|platform`),
 *   `DOMAIN_TAKEN` or `LIMIT_REACHED`.
 */
export async function submitStoreDomain(
  storeId: string,
  hostname: string,
): Promise<StoreDomainRecord> {
  return (await requestGraphql(ADD_STORE_DOMAIN, { storeId, hostname })).addStoreDomain;
}

/**
 * Checks a domain's records and certificate now ("Verify now").
 *
 * @param storeId - The store.
 * @param domainId - The domain.
 * @returns The domain after the check.
 * @throws GraphqlRequestError `RATE_LIMITED` after many checks.
 */
export async function requestDomainCheck(
  storeId: string,
  domainId: string,
): Promise<StoreDomainRecord> {
  return (await requestGraphql(VERIFY_STORE_DOMAIN, { storeId, id: domainId })).verifyStoreDomain;
}

/**
 * Makes an active domain the primary address, or the free address (null).
 *
 * @param storeId - The store.
 * @param domainId - The domain, or null.
 * @returns The new primary host.
 */
export async function submitPrimaryDomain(
  storeId: string,
  domainId: string | null,
): Promise<string> {
  return (await requestGraphql(SET_PRIMARY_STORE_DOMAIN, { storeId, id: domainId }))
    .setPrimaryStoreDomain.primaryHost;
}

/**
 * Removes a domain from the store.
 *
 * @param storeId - The store.
 * @param domainId - The domain.
 * @returns Nothing.
 */
export async function submitDomainRemoval(storeId: string, domainId: string): Promise<void> {
  await requestGraphql(REMOVE_STORE_DOMAIN, { storeId, id: domainId });
}

/**
 * Checks the sender email records now ("Verify now" on the sender card).
 *
 * @param storeId - The store.
 * @returns The sender domain after the check.
 * @throws GraphqlRequestError `RATE_LIMITED` after many checks, `NOT_FOUND` without a custom
 *   primary domain.
 */
export async function requestSenderDomainCheck(storeId: string): Promise<SenderDomainRecord> {
  return (await requestGraphql(VERIFY_STORE_SENDER_DOMAIN, { storeId })).verifyStoreSenderDomain;
}
