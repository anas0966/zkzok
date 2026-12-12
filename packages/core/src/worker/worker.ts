/**
 * Builds the background worker (P2-09, ADR-0019): the workflows in `workflows.ts` and the
 * activities over the database and storage, on one Temporal task queue. `apps/worker` runs
 * it; tests run it against the development server.
 * @module worker
 */
import { NativeConnection, Worker } from '@temporalio/worker';
import type { TemporalConfig } from '../modules/jobs/index.ts';
import { createJobActivities, type JobActivityDependencies } from './activities.ts';

/** A running worker's parts, to stop it cleanly. */
export interface JobWorker {
  readonly worker: Worker;
  readonly connection: NativeConnection;
}

/**
 * Connects to Temporal and creates the worker (bundling the workflows takes a few seconds).
 *
 * @param config - Address, namespace and task queue.
 * @param dependencies - Database and storage for the activities.
 * @returns The worker and its connection; call `worker.run()`, then close the connection.
 * @see createJobActivities - its activities.
 */
export async function createJobWorker(
  config: TemporalConfig,
  dependencies: JobActivityDependencies,
): Promise<JobWorker> {
  const connection = await NativeConnection.connect({ address: config.address });
  const worker = await Worker.create({
    connection,
    namespace: config.namespace,
    taskQueue: config.taskQueue,
    workflowsPath: new URL('./workflows.ts', import.meta.url).pathname,
    activities: createJobActivities(dependencies),
  });
  return { worker, connection };
}
