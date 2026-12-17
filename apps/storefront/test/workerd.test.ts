// The Worker as `wrangler dev` runs it on workerd, with a local KV namespace filled by
// `wrangler kv key put`: proves the code and its libraries work in the Workers runtime, through
// the same commands development uses (ADR-0020).
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWrangler, STOREFRONT_FOLDER, WRANGLER_ENV } from '../scripts/wrangler.ts';
import { buildStoreHostKey } from '../src/hosts.ts';
import { STORE_ID } from './fake-hosts.ts';

let stateDir = '';
let port = 0;
let server: ChildProcess | undefined;

/**
 * Finds a free local port.
 *
 * @returns The port.
 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('no port'));
      });
    });
  });
}

/**
 * Sends a GET with a given Host header to the local Worker.
 *
 * @param host - The Host header.
 * @param headers - Extra headers.
 * @returns Status, headers and body.
 */
function fetchAsHost(
  host: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      { host: '127.0.0.1', port, path: '/', headers: { ...headers, Host: host } },
      (incoming) => {
        let body = '';
        incoming.setEncoding('utf8');
        incoming.on('data', (chunk: string) => (body += chunk));
        incoming.on('end', () => {
          resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end();
  });
}

beforeAll(async () => {
  stateDir = mkdtempSync(join(tmpdir(), 'storefront-'));
  port = await findFreePort();
  runWrangler([
    'kv',
    'key',
    'put',
    buildStoreHostKey('shop.example'),
    JSON.stringify({ storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' }),
    '--binding',
    'STORE_HOSTS',
    '--local',
    '--persist-to',
    stateDir,
  ]);
  server = spawn(
    'pnpm',
    ['exec', 'wrangler', 'dev', '--port', String(port), '--persist-to', stateDir],
    { cwd: STOREFRONT_FOLDER, env: WRANGLER_ENV },
  );
  // Ready once the health check answers.
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ready = await fetchAsHost('127.0.0.1').then(
      (response) => response.status === 404,
      () => false,
    );
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('wrangler dev did not start');
});

afterAll(() => {
  server?.kill();
  rmSync(stateDir, { recursive: true, force: true });
});

describe('the Worker on workerd', () => {
  it('renders a store’s page from KV and a 404 for any other host', async () => {
    const page = await fetchAsHost('shop.example');
    expect(page.status).toBe(200);
    expect(page.body).toContain('<h1>قريبًا</h1>');
    const missing = await fetchAsHost('other.example', { 'Accept-Language': 'en' });
    expect(missing.status).toBe(404);
    expect(missing.body).toContain('Store not found');
    expect(missing.headers['content-security-policy']).toContain("default-src 'self'");
  });
});
