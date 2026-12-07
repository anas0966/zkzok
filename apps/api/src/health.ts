/**
 * Liveness and readiness endpoints.
 * @module api
 */
import type { FastifyInstance } from 'fastify';

/** Proves one dependency answers; rejects when it does not. */
export type DependencyProbe = () => Promise<void>;

/** The outcome of one probe. */
export interface DependencyCheck {
  /** `up` when it answered in time. */
  readonly status: 'up' | 'down';
  /** Time spent, in milliseconds. */
  readonly latencyMs: number;
  /** Why it is down; for the log only, never sent to clients. */
  readonly error?: unknown;
}

/**
 * Runs a probe with a timeout and measures it. Never throws.
 *
 * @param probe - The dependency probe.
 * @param timeoutMs - Give up after this long.
 * @returns Up or down, with latency, and the error when down.
 */
export async function checkDependencyHealth(
  probe: DependencyProbe,
  timeoutMs: number,
): Promise<DependencyCheck> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timed out after ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  try {
    await Promise.race([probe(), timeout]);
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    return { status: 'down', latencyMs: Math.round(performance.now() - started), error };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adds `GET /health/live` (the process answers; never checks dependencies, so a database
 * outage does not get the API restarted) and `GET /health/ready` (every dependency answers
 * in time: 200, else 503). Responses carry statuses and latencies only; errors go to the log.
 *
 * @param app - The Fastify instance.
 * @param probes - Dependency name → probe.
 * @param timeoutMs - Per-probe timeout.
 * @returns Nothing.
 * @see checkDependencyHealth - runs each probe.
 */
export function registerHealthRoutes(
  app: FastifyInstance,
  probes: Readonly<Record<string, DependencyProbe>>,
  timeoutMs: number,
): void {
  app.get('/health/live', () => ({ status: 'ok' }));
  app.get('/health/ready', async (request, reply) => {
    const names = Object.keys(probes);
    const checks = await Promise.all(
      names.map((name) =>
        checkDependencyHealth(probes[name] ?? (() => Promise.resolve()), timeoutMs),
      ),
    );
    const dependencies: Record<string, { status: string; latencyMs: number }> = {};
    for (const [index, name] of names.entries()) {
      const check = checks[index];
      if (!check) continue;
      if (check.error !== undefined)
        request.log.warn({ dependency: name, err: check.error }, 'dependency down');
      dependencies[name] = { status: check.status, latencyMs: check.latencyMs };
    }
    const ready = checks.every((check) => check.status === 'up');
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? 'ready' : 'not_ready', dependencies });
  });
}
