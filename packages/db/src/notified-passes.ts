/**
 * A worker loop driven by the database: a pass on each notification on a channel, and every
 * few seconds to catch a lost one (a restart, a dropped connection). Used by the storefront
 * cache publisher (P3-07) and the event dispatcher (P4-02a).
 * @module db
 */
import type { DatabaseClient } from './client.ts';

/** A running loop. */
export interface NotifiedPasses {
  /** Stops listening and waits for the pass in progress. */
  readonly stop: () => Promise<void>;
}

/** What `startNotifiedPasses` runs. */
export interface NotifiedPassesOptions {
  /** The channel `pg_notify` sends on. */
  readonly channel: string;
  /** Seconds between passes when no notification arrives. */
  readonly sweepSeconds: number;
  /** One pass; its failure is logged and the next pass retries. */
  readonly runPass: () => Promise<unknown>;
  /** Where failures go (the worker's logger). */
  readonly log: (error: unknown) => void;
}

/**
 * Starts the loop. Passes never overlap: a notification during a pass asks for one more after
 * it, however many arrive.
 *
 * @param client - The database client (its pool listens).
 * @param options - Channel, sweep interval, the pass and the logger.
 * @returns The loop, to stop on shutdown.
 */
export async function startNotifiedPasses(
  client: DatabaseClient,
  options: NotifiedPassesOptions,
): Promise<NotifiedPasses> {
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  const requestPass = (): void => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = options
      .runPass()
      .then(() => undefined)
      .catch((error: unknown) => {
        options.log(error);
      })
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          requestPass();
        }
      });
  };
  const listener = await client.pool.listen(options.channel, requestPass, requestPass);
  const timer = setInterval(requestPass, options.sweepSeconds * 1000);
  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await listener.unlisten();
      await running;
    },
  };
}
