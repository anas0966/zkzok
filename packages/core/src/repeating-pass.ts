/**
 * A worker pass repeated on a timer (the order expiry P4-06, the domain checks P3-08a, the cart
 * reminders P4-10): one pass now, then one every interval, never two at once; a failed pass is
 * logged and the next one tries again. Stopping waits for the pass in progress.
 * @module core
 */

/**
 * Starts a pass now and then every interval until stopped.
 *
 * @param runPass - One pass.
 * @param options - Its name in the log, where failures go, and how often.
 * @param options.label - The pass's name, e.g. `order expiry`.
 * @param options.log - Where a failure is reported.
 * @param options.intervalMs - How often, in milliseconds.
 * @returns A function that stops it, waiting for the pass in progress.
 */
export function startRepeatingPass(
  runPass: () => Promise<unknown>,
  options: {
    readonly label: string;
    readonly log: (message: string) => void;
    readonly intervalMs: number;
  },
): () => Promise<void> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const startPass = (): void => {
    if (busy) return;
    busy = true;
    running = runPass()
      .catch((error: unknown) => {
        options.log(`${options.label}: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        busy = false;
      });
  };
  startPass();
  const timer = setInterval(startPass, options.intervalMs);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
