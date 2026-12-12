/**
 * The jobs module's part of the admin GraphQL API (P2-09): a store's background jobs with
 * their progress and outcome, and cancelling one. Jobs belong to their kind's area
 * (`products` for image cleanup); the services check it per kind.
 * @module jobs
 */
import { builder, requireViewer, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import { JOB_KINDS, JOB_STATUSES } from './rules.ts';
import {
  cancelBackgroundJob,
  findBackgroundJob,
  listBackgroundJobs,
  type BackgroundJob,
} from './service.ts';

const JobKindEnum = builder.enumType('BackgroundJobKind', { values: JOB_KINDS });
const JobStatusEnum = builder.enumType('BackgroundJobStatus', { values: JOB_STATUSES });

const JobCountType = builder
  .objectRef<{ readonly name: string; readonly value: number }>('BackgroundJobCount')
  .implement({
    description: 'One count a finished job reports, e.g. `deleted`.',
    fields: (t) => ({ name: t.exposeString('name'), value: t.exposeInt('value') }),
  });

const BackgroundJobType = builder.objectRef<BackgroundJob>('BackgroundJob').implement({
  description: 'A store’s background job: its progress and how it ended.',
  fields: (t) => ({
    id: t.exposeID('id'),
    kind: t.field({ type: JobKindEnum, resolve: (job) => job.kind }),
    status: t.field({ type: JobStatusEnum, resolve: (job) => job.status }),
    progressDone: t.exposeInt('progressDone'),
    progressTotal: t.exposeInt('progressTotal', { nullable: true }),
    counts: t.field({
      type: [JobCountType],
      resolve: (job) => Object.entries(job.result ?? {}).map(([name, value]) => ({ name, value })),
    }),
    error: t.exposeString('error', { nullable: true }),
    createdAt: t.field({ type: 'DateTime', resolve: (job) => job.createdAt }),
    finishedAt: t.field({ type: 'DateTime', nullable: true, resolve: (job) => job.finishedAt }),
  }),
});

/**
 * The scope a field needs in a store: some access to it; the services check each kind's area.
 *
 * @param access - View to read, edit to cancel.
 * @returns The scope builder for `authScopes`.
 */
function requireStoreProducts(access: 'view' | 'edit') {
  return (_root: unknown, { storeId }: { storeId: string | number }) => ({
    storeAccess: { id: String(storeId), area: 'products' as const, access },
  });
}

/**
 * Registers the jobs module's types and fields on the shared builder.
 *
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see createGraphqlSchema - where it is called.
 */
export function registerJobGraphql(): void {
  builder.queryFields((t) => ({
    backgroundJob: t.field({
      type: BackgroundJobType,
      authScopes: requireStoreProducts('view'),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return findBackgroundJob(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    backgroundJobs: t.field({
      type: [BackgroundJobType],
      description: 'A store’s latest background jobs, newest first.',
      authScopes: requireStoreProducts('view'),
      args: { storeId: t.arg.id({ required: true }), limit: t.arg.int() },
      resolve: (_root, { storeId, limit }, context) => {
        const signedIn = requireViewer(context);
        return listBackgroundJobs(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          limit === null || limit === undefined ? {} : { limit },
        ).catch(rethrowAsGraphqlError);
      },
    }),
  }));
  builder.mutationFields((t) => ({
    cancelBackgroundJob: t.field({
      type: BackgroundJobType,
      description: 'Asks a running job to stop; it reads `cancelled` once the worker stops it.',
      authScopes: requireStoreProducts('edit'),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return cancelBackgroundJob(
          signedIn.database,
          context.jobs,
          signedIn.viewer.userId,
          storeId,
          id,
        ).catch(rethrowAsGraphqlError);
      },
    }),
  }));
}
