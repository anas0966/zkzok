/**
 * Public entry of the audit module (P1-07). The catalog also has its own dependency-free
 * entry for the browser: `@zkzok/core/audit/catalog`.
 * @module audit
 */
export * from './catalog.ts';
export { auditEvents, type AuditDetails } from './schema.ts';
export {
  listAuditEvents,
  maskIpAddress,
  recordAuditEvent,
  recordUserSecurityEvent,
  runAudited,
  type AuditActor,
  type AuditEvent,
  type AuditEventFilters,
  type AuditEventInput,
  type AuditEventPage,
  type AuditOrigin,
  type SecurityEventInput,
} from './service.ts';
