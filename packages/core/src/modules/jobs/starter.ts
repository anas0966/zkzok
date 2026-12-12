/**
 * Starts and cancels the workflows of store jobs (P2-09, ADR-0019). Services depend on the
 * `JobStarter` interface; the API gives them one backed by a Temporal client, which connects
 * on first use, so the API starts (and serves) while Temporal is down.
 * @module jobs
 */
import { Client, Connection, WorkflowExecutionAlreadyStartedError } from '@temporalio/client';
import type { JobWorkflowInputs, JobWorkflowName } from './workflows.ts';

/** Starts and cancels workflows; a fake stands in for Temporal in tests. */
export interface JobStarter {
  /**
   * Starts a workflow once: starting an id that already runs is not an error.
   *
   * @param workflow - Its name.
   * @param input - Its input.
   * @param workflowId - A stable id for what it is about.
   * @returns Resolves once Temporal has it.
   */
  start<Name extends JobWorkflowName>(
    workflow: Name,
    input: JobWorkflowInputs[Name],
    workflowId: string,
  ): Promise<void>;
  /**
   * Asks a workflow to stop; one that already finished is not an error.
   *
   * @param workflowId - Its id.
   * @returns Resolves once asked.
   */
  cancel(workflowId: string): Promise<void>;
}

/** Where Temporal is, and the queue the worker listens on. */
export interface TemporalConfig {
  readonly address: string;
  readonly namespace: string;
  readonly taskQueue: string;
}

/** A Temporal-backed starter, with a way to close its connection on shutdown. */
export interface TemporalJobStarter extends JobStarter {
  close(): Promise<void>;
}

/**
 * Tells whether Temporal answered that a workflow does not exist (it finished long ago).
 *
 * @param error - What the client threw.
 * @returns True for "workflow not found".
 */
function isWorkflowNotFound(error: unknown): boolean {
  return error instanceof Error && error.name === 'WorkflowNotFoundError';
}

/**
 * Creates a starter that talks to Temporal, connecting on first use.
 *
 * @param config - Address, namespace and task queue.
 * @returns The starter.
 * @see startStoreJob - a service that uses it.
 */
export function createTemporalJobStarter(config: TemporalConfig): TemporalJobStarter {
  let connecting: Promise<Client> | null = null;

  /**
   * Connects once; a failed attempt is forgotten so the next call tries again.
   *
   * @returns The client.
   */
  async function readClient(): Promise<Client> {
    connecting ??= Connection.connect({ address: config.address }).then(
      (connection) => new Client({ connection, namespace: config.namespace }),
      (error: unknown) => {
        connecting = null;
        throw error;
      },
    );
    return connecting;
  }

  return {
    async start(workflow, input, workflowId) {
      const client = await readClient();
      try {
        await client.workflow.start(workflow, {
          taskQueue: config.taskQueue,
          workflowId,
          args: [input],
        });
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
      }
    },
    async cancel(workflowId) {
      const client = await readClient();
      try {
        await client.workflow.getHandle(workflowId).cancel();
      } catch (error) {
        if (!isWorkflowNotFound(error)) throw error;
      }
    },
    async close() {
      if (!connecting) return;
      const client = await connecting.catch(() => null);
      connecting = null;
      await client?.connection.close();
    },
  };
}
