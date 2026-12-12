/**
 * The workflows a store's services start (P2-09, ADR-0019): their names and inputs, shared by
 * the API (which starts them) and the worker (which runs them). Each input carries the
 * context of whoever started it, so every activity runs in that store's context only.
 * @module jobs
 */

/** The person, account and store a workflow acts for (its activities open this context). */
export interface JobTenant {
  readonly userId: string;
  readonly accountId: string;
  readonly storeId: string;
}

/** Deletes an upload left pending once its time is up. */
export interface RemoveExpiredUploadInput {
  readonly tenant: JobTenant;
  readonly mediaId: string;
  /** How long to wait before checking, in milliseconds. */
  readonly afterMs: number;
}

/** Deletes images that products or collections released, unless something still uses them. */
export interface RemoveReleasedMediaInput {
  readonly tenant: JobTenant;
  /** The job row that reports progress and outcome. */
  readonly jobId: string;
  readonly mediaIds: readonly string[];
}

/** Imports a file's products in batches (P2-10). */
export interface RunProductImportInput {
  readonly tenant: JobTenant;
  readonly jobId: string;
  readonly importId: string;
}

/** Each workflow's input, by name (the names the worker registers). */
export interface JobWorkflowInputs {
  readonly removeExpiredUpload: RemoveExpiredUploadInput;
  readonly removeReleasedMedia: RemoveReleasedMediaInput;
  readonly runProductImport: RunProductImportInput;
}
export type JobWorkflowName = keyof JobWorkflowInputs;

/** How long an upload may stay pending before it is deleted: a day. */
export const PENDING_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Builds a workflow's id from what it is about, so the same thing never runs twice at once.
 *
 * @param prefix - What kind of thing (`media-expiry`, `job`).
 * @param id - Its id.
 * @returns The workflow id.
 */
export function buildWorkflowId(prefix: 'media-expiry' | 'job', id: string): string {
  return `${prefix}-${id}`;
}
