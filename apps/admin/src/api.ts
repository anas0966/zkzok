/**
 * Calls to the zkzok API through the `/api` proxy (vite.config.ts).
 * @module admin
 */

/** Readiness of the API and its dependencies, as `/health/ready` reports it. */
export interface ApiHealth {
  /** `ready` when the API and all its dependencies answer. */
  readonly status: 'ready' | 'not_ready';
}

/**
 * Asks the API whether it is ready. A 503 is a valid answer (`not_ready`).
 *
 * @param fetchImpl - `fetch`, replaceable in tests.
 * @returns The readiness.
 * @throws Error when the API cannot be reached or answers something unexpected.
 */
export async function fetchApiHealth(fetchImpl: typeof fetch = fetch): Promise<ApiHealth> {
  const response = await fetchImpl('/api/health/ready', {
    headers: { accept: 'application/json' },
  });
  if (response.status !== 200 && response.status !== 503) {
    throw new Error(`API health answered ${String(response.status)}`);
  }
  const body = (await response.json()) as { status?: unknown };
  return { status: body.status === 'ready' ? 'ready' : 'not_ready' };
}
