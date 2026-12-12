/**
 * Public entry of the jobs module (P2-09, ADR-0019): a store's background jobs (recorded
 * here, run by Temporal in `apps/worker`), the workflows' names and inputs, and the starter
 * the API gives services. This module imports no other domain module's services except
 * permissions, so any module can start jobs without a cycle.
 * @module jobs
 */
export * from './rules.ts';
export { backgroundJobs } from './schema.ts';
export { readTemporalConfig } from './config.ts';
export { registerJobGraphql } from './graphql.ts';
export {
  JobError,
  cancelBackgroundJob,
  findBackgroundJob,
  recordJobOutcome,
  listBackgroundJobs,
  markJobRunning,
  scheduleMediaExpiry,
  startMediaCleanup,
  startStoreJob,
  updateJobProgress,
  type BackgroundJob,
  type JobErrorCode,
  type JobOutcome,
  type StoreJobRequest,
} from './service.ts';
export {
  createTemporalJobStarter,
  type JobStarter,
  type TemporalConfig,
  type TemporalJobStarter,
} from './starter.ts';
export {
  PENDING_MEDIA_TTL_MS,
  buildWorkflowId,
  type RemoveReleasedMediaInput,
  type RunProductImportInput,
  type RemoveExpiredUploadInput,
  type JobTenant,
  type JobWorkflowInputs,
  type JobWorkflowName,
} from './workflows.ts';
