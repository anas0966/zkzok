// A stand-in for Temporal in the core tests (P2-09): records the workflows services start
// and cancel, and can refuse, as an unreachable Temporal would.
import type { JobStarter, JobWorkflowName } from '../src/modules/jobs/index.ts';

/** One workflow a service started. */
export interface StartedWorkflow {
  readonly workflow: JobWorkflowName;
  readonly input: unknown;
  readonly workflowId: string;
}

/** The fake starter, what it saw, and whether it refuses. */
export const fakeJobs: JobStarter & {
  started: StartedWorkflow[];
  cancelled: string[];
  unavailable: boolean;
} = {
  started: [],
  cancelled: [],
  unavailable: false,
  start(workflow, input, workflowId) {
    if (this.unavailable) return Promise.reject(new Error('Temporal is unavailable.'));
    this.started.push({ workflow, input, workflowId });
    return Promise.resolve();
  },
  cancel(workflowId) {
    if (this.unavailable) return Promise.reject(new Error('Temporal is unavailable.'));
    this.cancelled.push(workflowId);
    return Promise.resolve();
  },
};
