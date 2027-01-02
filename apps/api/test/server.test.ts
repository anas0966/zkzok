import { describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { checkDependencyHealth } from '../src/health.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({
  DATABASE_URL: 'postgres://zkzok_app:x@127.0.0.1:5432/zkzok',
  REDIS_URL: 'redis://127.0.0.1:6379',
  CORS_ORIGINS: 'http://127.0.0.1:4320, https://admin.zkzok.com',
  LOG_LEVEL: 'silent',
  APP_URL: 'http://127.0.0.1:4320',
  AUTH_SECRET: 'test-only-secret-with-at-least-32-characters',
  SMTP_URL: 'smtp://127.0.0.1:1025',
});

const healthy = (): Promise<void> => Promise.resolve();
const failing = (): Promise<void> =>
  Promise.reject(new Error('password authentication failed for user "zkzok_app"'));
const hanging = (): Promise<void> => new Promise(() => undefined);

describe('readApiConfig', () => {
  it('applies defaults and splits the CORS origins', () => {
    expect(config.API_PORT).toBe(3000);
    expect(config.API_HOST).toBe('127.0.0.1');
    expect(config.CORS_ORIGINS).toEqual(['http://127.0.0.1:4320', 'https://admin.zkzok.com']);
  });

  it('trusts no proxy by default and accepts addresses and ranges', () => {
    expect(config.TRUST_PROXY).toEqual([]);
    const behindProxy = readApiConfig({
      ...process.env,
      DATABASE_URL: 'postgres://a@b/c',
      REDIS_URL: 'redis://x',
      APP_URL: 'http://127.0.0.1:4320',
      AUTH_SECRET: 'test-only-secret-with-at-least-32-characters',
      SMTP_URL: 'smtp://127.0.0.1:1025',
      TRUST_PROXY: '127.0.0.1, 10.0.0.0/24',
    });
    expect(behindProxy.TRUST_PROXY).toEqual(['127.0.0.1', '10.0.0.0/24']);
    expect(() => readApiConfig({ ...process.env, TRUST_PROXY: 'everyone' })).toThrow(/TRUST_PROXY/);
  });

  it('rejects a CORS origin that is not a URL and a wildcard', () => {
    expect(() =>
      readApiConfig({
        ...process.env,
        DATABASE_URL: 'postgres://a@b/c',
        REDIS_URL: 'redis://x',
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/CORS_ORIGINS/);
  });
});

describe('checkDependencyHealth', () => {
  it('reports up with its latency, down on error, and down on timeout', async () => {
    expect(await checkDependencyHealth(healthy, 100)).toMatchObject({ status: 'up' });
    expect(await checkDependencyHealth(failing, 100)).toMatchObject({ status: 'down' });
    const slow = await checkDependencyHealth(hanging, 50);
    expect(slow.status).toBe('down');
    expect(slow.latencyMs).toBeGreaterThanOrEqual(45);
  });
});

describe('API server', () => {
  it('answers liveness without touching dependencies', async () => {
    const app = buildServer({ config, probes: { postgres: hanging, valkey: hanging } });
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('is ready when every dependency answers', async () => {
    const app = buildServer({ config, probes: { postgres: healthy, valkey: healthy } });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ready',
      dependencies: { postgres: { status: 'up' }, valkey: { status: 'up' } },
    });
    await app.close();
  });

  it('is not ready when one fails, without leaking the error', async () => {
    const app = buildServer({ config, probes: { postgres: failing, valkey: healthy } });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: 'not_ready',
      dependencies: { postgres: { status: 'down' } },
    });
    expect(response.body).not.toContain('password');
    await app.close();
  });

  it('sends security headers and a request id', async () => {
    const app = buildServer({ config, probes: {} });
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['strict-transport-security']).toBeDefined();
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    await app.close();
  });

  it('allows CORS only for configured origins', async () => {
    const app = buildServer({ config, probes: {} });
    const allowed = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'https://admin.zkzok.com' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe('https://admin.zkzok.com');
    const refused = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'https://evil.example' },
    });
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });

  it('resolves the request language from Accept-Language, Arabic by default', async () => {
    const app = buildServer({ config, probes: {} });
    app.get('/test/locale', (request) => ({ locale: request.locale }));
    const english = await app.inject({
      method: 'GET',
      url: '/test/locale',
      headers: { 'accept-language': 'en-US,ar;q=0.5' },
    });
    expect(english.json()).toEqual({ locale: 'en' });
    expect(english.headers['content-language']).toBe('en');
    const none = await app.inject({ method: 'GET', url: '/test/locale' });
    expect(none.json()).toEqual({ locale: 'ar' });
    await app.close();
  });

  it('answers unknown routes and unexpected errors with codes, never details', async () => {
    const app = buildServer({ config, probes: {} });
    app.get('/test/boom', () => {
      throw new Error('secret internal detail');
    });
    const missing = await app.inject({ method: 'GET', url: '/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: { code: 'not_found' } });
    const boom = await app.inject({ method: 'GET', url: '/test/boom' });
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toEqual({
      error: { code: 'internal_error', requestId: boom.headers['x-request-id'] },
    });
    expect(boom.body).not.toContain('secret');
    await app.close();
  });
});

describe('request log privacy (P1-10)', () => {
  it('logs the path, a masked address and the status; no query, headers or cookies', async () => {
    const lines: string[] = [];
    const app = buildServer({
      config: { ...config, LOG_LEVEL: 'info', TRUST_PROXY: ['127.0.0.1'] },
      probes: {},
      logStream: { write: (line) => lines.push(line) },
    });
    await app.inject({
      method: 'GET',
      url: '/health/live?email=rania%40example.com&code=123456',
      remoteAddress: '127.0.0.1',
      headers: {
        cookie: 'zkzok.session_token=secret-session',
        authorization: 'Bearer secret-token',
        'x-forwarded-for': '203.0.113.77',
      },
    });
    await app.close();
    const log = lines.join('\n');
    expect(log).toContain('"path":"/health/live"');
    expect(log).toContain('"ip":"203.0.x.x"');
    expect(log).toContain('"statusCode":200');
    for (const secret of ['rania', '123456', 'secret-session', 'secret-token', '203.0.113.77']) {
      expect(log).not.toContain(secret);
    }
  });

  it('never logs a body, so an app’s keys sent to connect it stay out (P5-15)', async () => {
    const lines: string[] = [];
    const app = buildServer({
      config: { ...config, LOG_LEVEL: 'info' },
      probes: {},
      logStream: { write: (line) => lines.push(line) },
    });
    const secretKey = 'sk_test_never_in_the_log_4242';
    // A route that fails once it has the body: the error is logged, never what was sent.
    app.post('/boom', () => {
      throw new Error('The provider refused.');
    });
    const failed = await app.inject({
      method: 'POST',
      url: '/boom',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        query: 'mutation { connectApp { appId } }',
        variables: { credentials: [{ name: 'secretKey', value: secretKey }] },
      }),
    });
    await app.close();
    expect(failed.statusCode).toBe(500);
    const log = lines.join('\n');
    expect(log).toContain('"path":"/boom"');
    expect(log).toContain('The provider refused.');
    expect(log).not.toContain(secretKey);
    expect(log).not.toContain('connectApp');
  });
});
