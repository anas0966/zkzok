/**
 * Services of the jobs module (P2-09, ADR-0019): start a store's background job (recorded,
 * then handed to Temporal), read and cancel jobs with the permission of their kind's area,
 * and, for the worker, record progress and outcome in the store's context. Starting the
 * expiry of a pending upload is here too, as best effort.
 * @module jobs
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { ServiceError, parseServiceInput } from '../../errors.ts';
import { resolveStoreAreaScope, type StoreAreaScope } from '../permissions/index.ts';
import { JOB_AREAS, JOB_KINDS, JOB_LIMITS, isJobFinished, type JobKind } from './rules.ts';
import { backgroundJobs } from './schema.ts';
import type { JobStarter } from './starter.ts';
import { PENDING_MEDIA_TTL_MS, buildWorkflowId, type JobTenant } from './workflows.ts';

/** Why a jobs request was refused. */
export type JobErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'INVALID_STATE';

/** A refused jobs request. */
export class JobError extends ServiceError<JobErrorCode> {}

export type BackgroundJob = typeof backgroundJobs.$inferSelect;

/** What a job is asked to do: the kind, and its input. */
export type StoreJobRequest =
  | {
      readonly kind: 'media_cleanup';
      /** Images that products or collections released. */
      readonly mediaIds: readonly string[];
    }
  | {
      readonly kind: 'product_import';
      /** The import (imports module) whose products to import. */
      readonly importId: string;
      /** How many products it will handle, for the progress. */
      readonly total: number;
    };

/** How a job ended, as the worker reports it. */
export type JobOutcome =
  | { readonly status: 'succeeded'; readonly result: Record<string, number> }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'cancelled' };

/** What a list of jobs asks for. */
const JOB_LIST_QUERY = z.object({
  limit: z.number().int().min(1).max(JOB_LIMITS.listSize).default(20),
});

/**
 * Finds the job kinds a person may read (or cancel) in a store, from the areas they belong to.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to start or cancel.
 * @returns The store's context and the kinds allowed (at least one).
 * @throws JobError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED` when no kind is allowed.
 */
async function requireJobKinds(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: 'view' | 'edit',
): Promise<{ readonly scope: StoreAreaScope; readonly kinds: JobKind[] }> {
  const areas = [...new Set(Object.values(JOB_AREAS))];
  const answers = await Promise.all(
    areas.map(async (area) => ({
      area,
      scope: await resolveStoreAreaScope(client, userId, storeId, area, required),
    })),
  );
  const allowed = answers.flatMap((answer) =>
    typeof answer.scope === 'string' ? [] : [{ area: answer.area, scope: answer.scope }],
  );
  const first = allowed[0];
  if (!first) {
    const refusal = answers[0]?.scope;
    throw new JobError(typeof refusal === 'string' ? refusal : 'FORBIDDEN');
  }
  const areasAllowed = new Set(allowed.map((entry) => entry.area));
  return {
    scope: first.scope,
    kinds: JOB_KINDS.filter((kind) => areasAllowed.has(JOB_AREAS[kind])),
  };
}

/**
 * Reads one of the store's jobs among the kinds allowed, or refuses.
 *
 * @param tx - The store's transaction.
 * @param jobId - The job.
 * @param kinds - The kinds the person may see.
 * @returns The job.
 * @throws JobError `NOT_FOUND`.
 */
async function requireBackgroundJob(
  tx: TenantTransaction,
  jobId: string,
  kinds: readonly JobKind[],
): Promise<BackgroundJob> {
  const [job] = z.uuid().safeParse(jobId).success
    ? await tx
        .select()
        .from(backgroundJobs)
        .where(and(eq(backgroundJobs.id, jobId), inArray(backgroundJobs.kind, [...kinds])))
    : [];
  if (!job) throw new JobError('NOT_FOUND');
  return job;
}

/**
 * Checks a job request's input and says how many items it will handle.
 *
 * @param request - The kind and its input.
 * @returns The total for the progress.
 * @throws JobError `VALIDATION` (`mediaIds`, `importId`, `total`).
 */
function readJobTotal(request: StoreJobRequest): number {
  if (request.kind === 'media_cleanup') {
    return parseServiceInput(
      z.array(z.uuid()).min(1).max(JOB_LIMITS.mediaPerJob),
      [...new Set(request.mediaIds)],
      (field) => new JobError('VALIDATION', field ? `mediaIds.${field}` : 'mediaIds'),
    ).length;
  }
  parseServiceInput(z.uuid(), request.importId, () => new JobError('VALIDATION', 'importId'));
  return parseServiceInput(
    z.number().int().min(0),
    request.total,
    () => new JobError('VALIDATION', 'total'),
  );
}

/**
 * Starts a store's background job: records it as queued, then hands it to the worker. When
 * the worker cannot be reached, the job is recorded as failed (`unavailable`), not lost.
 *
 * @param client - The database client.
 * @param starter - Starts workflows (Temporal).
 * @param userId - Who starts it (needs edit in the kind's area).
 * @param storeId - The store.
 * @param request - The kind and its input.
 * @returns The job as recorded.
 * @throws JobError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see findBackgroundJob - reading it afterwards.
 */
export async function startStoreJob(
  client: DatabaseClient,
  starter: JobStarter,
  userId: string,
  storeId: string,
  request: StoreJobRequest,
): Promise<BackgroundJob> {
  const { scope, kinds } = await requireJobKinds(client, userId, storeId, 'edit');
  if (!kinds.includes(request.kind)) throw new JobError('FORBIDDEN');
  const total = readJobTotal(request);
  const tenant: JobTenant = { ...scope.context, storeId };
  const [job] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .insert(backgroundJobs)
      .values({ storeId, kind: request.kind, progressTotal: total, createdBy: userId })
      .returning(),
  );
  if (!job) throw new Error('Job was not recorded.');
  const workflowId = buildWorkflowId('job', job.id);
  try {
    if (request.kind === 'media_cleanup') {
      await starter.start(
        'removeReleasedMedia',
        { tenant, jobId: job.id, mediaIds: [...new Set(request.mediaIds)] },
        workflowId,
      );
    } else {
      await starter.start(
        'runProductImport',
        { tenant, jobId: job.id, importId: request.importId },
        workflowId,
      );
    }
  } catch {
    return recordJobOutcome(client, tenant, job.id, { status: 'failed', error: 'unavailable' });
  }
  const [started] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(backgroundJobs)
      .set({ workflowId, updatedAt: new Date() })
      .where(eq(backgroundJobs.id, job.id))
      .returning(),
  );
  return started ?? job;
}

/**
 * Has images that deleted products or collections released cleaned up, when there are any.
 * The deletion already happened, so a job that cannot start never undoes it: it is recorded
 * as failed, or (when even that is refused) the images simply stay.
 *
 * @param client - The database client.
 * @param starter - Starts workflows (Temporal).
 * @param userId - Who deleted them.
 * @param storeId - The store.
 * @param mediaIds - The released images.
 * @returns The cleanup job, or `null` when there was nothing to clean up or no job started.
 * @see startStoreJob - the job.
 */
export async function startMediaCleanup(
  client: DatabaseClient,
  starter: JobStarter,
  userId: string,
  storeId: string,
  mediaIds: readonly string[],
): Promise<BackgroundJob | null> {
  if (mediaIds.length === 0) return null;
  return startStoreJob(client, starter, userId, storeId, { kind: 'media_cleanup', mediaIds }).catch(
    () => null,
  );
}

/**
 * Starts the expiry of a pending upload: after a day, it is deleted if still pending. Best
 * effort: when the worker cannot be reached the upload still goes ahead, and the answer says
 * so (the starter logs why).
 *
 * @param client - The database client.
 * @param starter - Starts workflows (Temporal).
 * @param userId - Who uploads (needs products: edit).
 * @param storeId - The store.
 * @param mediaId - The pending upload.
 * @returns True when the expiry was scheduled.
 * @see requestMediaUpload - the upload it follows.
 */
export async function scheduleMediaExpiry(
  client: DatabaseClient,
  starter: JobStarter,
  userId: string,
  storeId: string,
  mediaId: string,
): Promise<boolean> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'products', 'edit');
  if (typeof scope === 'string') return false;
  try {
    await starter.start(
      'removeExpiredUpload',
      { tenant: { ...scope.context, storeId }, mediaId, afterMs: PENDING_MEDIA_TTL_MS },
      buildWorkflowId('media-expiry', mediaId),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads one of a store's jobs, if its kind's area is open to the person.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs view in the kind's area).
 * @param storeId - The store.
 * @param jobId - The job.
 * @returns The job.
 * @throws JobError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findBackgroundJob(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  jobId: string,
): Promise<BackgroundJob> {
  const { scope, kinds } = await requireJobKinds(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => requireBackgroundJob(tx, jobId, kinds));
}

/**
 * Lists a store's latest jobs of the kinds open to the person, newest first.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs view in at least one kind's area).
 * @param storeId - The store.
 * @param query - How many.
 * @param query.limit - The most jobs (up to 100; 20 by default).
 * @returns The jobs.
 * @throws JobError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listBackgroundJobs(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: { readonly limit?: number } = {},
): Promise<BackgroundJob[]> {
  const { scope, kinds } = await requireJobKinds(client, userId, storeId, 'view');
  const parsed = parseServiceInput(
    JOB_LIST_QUERY,
    query,
    (field) => new JobError('VALIDATION', field),
  );
  return runInTenantContext(client, scope.context, (tx) =>
    tx
      .select()
      .from(backgroundJobs)
      .where(inArray(backgroundJobs.kind, kinds))
      .orderBy(desc(backgroundJobs.createdAt), desc(backgroundJobs.id))
      .limit(parsed.limit),
  );
}

/**
 * Asks a running or queued job to stop. The worker records it as cancelled once it stops.
 *
 * @param client - The database client.
 * @param starter - Cancels workflows (Temporal).
 * @param userId - Who cancels it (needs edit in the kind's area).
 * @param storeId - The store.
 * @param jobId - The job.
 * @returns The job as it stands (still running until the worker stops it).
 * @throws JobError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE` (already finished).
 */
export async function cancelBackgroundJob(
  client: DatabaseClient,
  starter: JobStarter,
  userId: string,
  storeId: string,
  jobId: string,
): Promise<BackgroundJob> {
  const { scope, kinds } = await requireJobKinds(client, userId, storeId, 'edit');
  const job = await runInTenantContext(client, scope.context, (tx) =>
    requireBackgroundJob(tx, jobId, kinds),
  );
  if (isJobFinished(job.status) || !job.workflowId) throw new JobError('INVALID_STATE');
  await starter.cancel(job.workflowId);
  return job;
}

/**
 * Records that the worker started a job (the worker calls it; no permission check).
 *
 * @param client - The database client.
 * @param tenant - The context recorded when the job started.
 * @param jobId - The job.
 * @returns The job, or `null` once it finished (a retry after the end).
 * @see recordJobOutcome - the end.
 */
export async function markJobRunning(
  client: DatabaseClient,
  tenant: JobTenant,
  jobId: string,
): Promise<BackgroundJob | null> {
  const [job] = await runInTenantContext(client, tenant, (tx) =>
    tx
      .update(backgroundJobs)
      .set({ status: 'running', updatedAt: new Date() })
      .where(
        and(
          eq(backgroundJobs.id, jobId),
          notInArray(backgroundJobs.status, ['succeeded', 'failed', 'cancelled']),
        ),
      )
      .returning(),
  );
  return job ?? null;
}

/**
 * Records how many items a running job has handled (the worker calls it).
 *
 * @param client - The database client.
 * @param tenant - The context recorded when the job started.
 * @param jobId - The job.
 * @param done - Items handled so far.
 * @returns Resolves once recorded (a finished job is left as it is).
 */
export async function updateJobProgress(
  client: DatabaseClient,
  tenant: JobTenant,
  jobId: string,
  done: number,
): Promise<void> {
  await runInTenantContext(client, tenant, (tx) =>
    tx
      .update(backgroundJobs)
      .set({ progressDone: Math.max(0, Math.trunc(done)), updatedAt: new Date() })
      .where(and(eq(backgroundJobs.id, jobId), eq(backgroundJobs.status, 'running'))),
  );
}

/**
 * Records how a job ended (the worker calls it, as does a start that could not reach it). A
 * job that already ended keeps its first outcome.
 *
 * @param client - The database client.
 * @param tenant - The context recorded when the job started.
 * @param jobId - The job.
 * @param outcome - Succeeded with counts, failed with a reason, or cancelled.
 * @returns The job as it now stands.
 * @throws JobError `NOT_FOUND` when the job is not the store's.
 */
export async function recordJobOutcome(
  client: DatabaseClient,
  tenant: JobTenant,
  jobId: string,
  outcome: JobOutcome,
): Promise<BackgroundJob> {
  return runInTenantContext(client, tenant, async (tx) => {
    const now = new Date();
    const [finished] = await tx
      .update(backgroundJobs)
      .set({
        status: outcome.status,
        result: outcome.status === 'succeeded' ? outcome.result : null,
        error: outcome.status === 'failed' ? outcome.error.slice(0, JOB_LIMITS.errorLength) : null,
        updatedAt: now,
        finishedAt: now,
      })
      .where(
        and(
          eq(backgroundJobs.id, jobId),
          notInArray(backgroundJobs.status, ['succeeded', 'failed', 'cancelled']),
        ),
      )
      .returning();
    return finished ?? requireBackgroundJob(tx, jobId, JOB_KINDS);
  });
}
