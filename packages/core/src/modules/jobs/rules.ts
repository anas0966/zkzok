/**
 * Pure rules of the jobs module (P2-09, ADR-0019): what kinds of background job a store has,
 * where a job stands, which permission area each kind belongs to, and limits.
 * Dependency-free, so the admin applies exactly what the server enforces.
 * @module jobs
 */

/**
 * What a background job does: `media_cleanup` deletes images nothing uses any more;
 * `product_import` imports a file's products (P2-10).
 */
export const JOB_KINDS = ['media_cleanup', 'product_import'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** Where a job stands: waiting for the worker, running, or finished one of three ways. */
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** The permission area each kind belongs to: reading it needs view, cancelling it edit. */
export const JOB_AREAS = {
  media_cleanup: 'products',
  product_import: 'products',
} as const satisfies Record<JobKind, string>;

/** How much a job may hold, and how many a list shows. */
export const JOB_LIMITS = {
  /** The longest error kept on a failed job. */
  errorLength: 500,
  /** The most jobs one list returns. */
  listSize: 100,
  /** The most images one cleanup job may handle. */
  mediaPerJob: 5_000,
} as const;

/**
 * Tells whether a job has finished (succeeded, failed or cancelled), so it can no longer change.
 *
 * @param status - The job's status.
 * @returns True once finished.
 */
export function isJobFinished(status: JobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}
