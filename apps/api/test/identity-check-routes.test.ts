// The identity provider's simulator page (docs/tasks/P5-03-business-verification.md, P5-03b):
// served only with IDENTITY_SIMULATOR, it shows the two answers and records the chosen one;
// the reference is escaped; off, the route does not exist.
import type { DatabaseClient } from '@zkzok/db';
import { describe, expect, it, vi } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const applied = vi.hoisted(() => ({ calls: [] as unknown[], answer: true }));
vi.mock('@zkzok/core/verification', () => ({
  applyIdentityCheckResult: (_database: unknown, result: unknown) => {
    applied.calls.push(result);
    return Promise.resolve(applied.answer);
  },
}));

/**
 * Builds the server with the simulator on or off.
 *
 * @param simulator - Whether `IDENTITY_SIMULATOR` is on.
 * @returns The server.
 */
function buildSimulatorServer(simulator: boolean) {
  const config = readApiConfig({
    DATABASE_URL: 'postgres://zkzok_app:x@127.0.0.1:5432/zkzok',
    REDIS_URL: 'redis://127.0.0.1:6379',
    LOG_LEVEL: 'silent',
    APP_URL: 'http://127.0.0.1:4320',
    AUTH_SECRET: 'test-only-secret-with-at-least-32-characters',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    IDENTITY_SIMULATOR: String(simulator),
  });
  return buildServer({
    config,
    probes: {},
    identityChecks: { database: {} as DatabaseClient },
  });
}

const REFERENCE = '01a28069-8da3-74ed-bb1d-28ca6d8faf66:01a28069-8da3-74ed-bb1d-28ca6d8faf67';

describe('the identity simulator page', () => {
  it('shows the answers with the reference escaped, and records the chosen one', async () => {
    const app = buildSimulatorServer(true);
    const page = await app.inject({
      url: `/identity-checks/sim_abc?reference=${encodeURIComponent(`${REFERENCE}"><b>`)}`,
    });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Approve identity');
    expect(page.body).toContain('&quot;&gt;&lt;b&gt;');
    expect(page.body).not.toContain('"><b>');

    const answer = await app.inject({
      method: 'POST',
      url: '/identity-checks/sim_abc',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ reference: REFERENCE, status: 'verified' }).toString(),
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.body).toContain('Identity verified');
    expect(applied.calls).toEqual([
      { reference: REFERENCE, checkId: 'sim_abc', status: 'verified' },
    ]);

    // A check that is not the owner's current one.
    applied.answer = false;
    const stale = await app.inject({
      method: 'POST',
      url: '/identity-checks/sim_old',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ reference: REFERENCE, status: 'failed' }).toString(),
    });
    expect(stale.statusCode).toBe(404);
    applied.answer = true;
    // Only the simulator's checks, and only the two answers.
    expect(
      (await app.inject({ url: `/identity-checks/real_1?reference=${REFERENCE}` })).statusCode,
    ).toBe(404);
    const odd = await app.inject({
      method: 'POST',
      url: '/identity-checks/sim_abc',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ reference: REFERENCE, status: 'approved' }).toString(),
    });
    expect(odd.statusCode).toBe(400);
    await app.close();
  });

  it('does not exist without IDENTITY_SIMULATOR', async () => {
    const app = buildSimulatorServer(false);
    expect(
      (await app.inject({ url: `/identity-checks/sim_abc?reference=${REFERENCE}` })).statusCode,
    ).toBe(404);
    const answer = await app.inject({
      method: 'POST',
      url: '/identity-checks/sim_abc',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ reference: REFERENCE, status: 'verified' }).toString(),
    });
    expect(answer.statusCode).toBe(404);
    await app.close();
  });
});
