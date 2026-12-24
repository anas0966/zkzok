/**
 * The domains module (P3-08a, ADR-0026): a store's own domains, their checks, the hosts the
 * storefront serves, and sender email authentication (P4-02c).
 * @module domains
 */
export {
  createLocalDnsResolver,
  createLocalEmailIdentityProvider,
  createLocalHostnameProvider,
  createSystemDnsResolver,
  type CertificateState,
  type CustomHostnameProvider,
  type DnsResolver,
  type DomainServices,
  type EmailIdentityProvider,
  type EmailIdentityState,
  type RecordState,
} from './checks.ts';
export { readDomainsConfig, type DomainsConfig } from './config.ts';
export { registerDomainGraphql } from './graphql.ts';
export {
  describeDomainRecords,
  DOMAIN_LIMITS,
  DomainError,
  isApexDomain,
  normalizeDomainHost,
  type DomainErrorCode,
  type DomainHostProblem,
  type DomainRecord,
  type DomainRouting,
} from './rules.ts';
export {
  domainHostnames,
  storeDomains,
  storeSenderDomains,
  type DomainStatus,
  type SenderDomainStatus,
  type SslStatus,
} from './schema.ts';
export {
  describeSenderRecords,
  isSenderTextAccepted,
  readSenderDomain,
  type DkimRecord,
  type SenderDnsTargets,
  type SenderRecord,
} from './sender-rules.ts';
export {
  checkPendingSenderDomains,
  type CheckedSenderRecord,
  type StoreSenderDomain,
} from './sender-domains.ts';
export {
  addStoreDomain,
  checkPendingDomains,
  readStoreMessageOrigin,
  type StoreMessageOrigin,
  listStoreDomains,
  listStoreHosts,
  removeStoreDomain,
  setPrimaryStoreDomain,
  startDomainChecker,
  verifyStoreDomain,
  verifyStoreSenderDomain,
  type CheckedDomainRecord,
  type DomainsDependencies,
  type StoreDomain,
  type StoreDomainList,
  type StoreHostList,
} from './service.ts';
