/**
 * The domains module (P3-08a, ADR-0026): a store's own domains, their checks and the hosts
 * the storefront serves.
 * @module domains
 */
export {
  createLocalDnsResolver,
  createLocalHostnameProvider,
  createSystemDnsResolver,
  type CertificateState,
  type CustomHostnameProvider,
  type DnsResolver,
  type DomainServices,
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
export { domainHostnames, storeDomains, type DomainStatus, type SslStatus } from './schema.ts';
export {
  addStoreDomain,
  checkPendingDomains,
  listStoreDomains,
  listStoreHosts,
  removeStoreDomain,
  setPrimaryStoreDomain,
  startDomainChecker,
  verifyStoreDomain,
  type CheckedDomainRecord,
  type DomainsDependencies,
  type StoreDomain,
  type StoreDomainList,
  type StoreHostList,
} from './service.ts';
