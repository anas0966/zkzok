/**
 * Public entry of the audit module (P1-07). The catalog also has its own dependency-free
 * entry for the browser: `@zkzok/core/audit/catalog`.
 * @module audit
 */
export * from './catalog.ts';
export { runAccountAudited } from './graphql-audited.ts';
export { auditEvents, type AuditDetails } from './schema.ts';
export {
  listAuditEvents,
  maskIpAddress,
  recordAuditEvent,
  recordSystemAuditEvent,
  SYSTEM_AUDIT_ACTOR,
  recordUserSecurityEvent,
  buildAuditNameList,
  runAudited,
  type AuditActor,
  type AuditEvent,
  type AuditEventFilters,
  type AuditEventInput,
  type AuditEventPage,
  type AuditOrigin,
  type SecurityEventInput,
} from './service.ts';
