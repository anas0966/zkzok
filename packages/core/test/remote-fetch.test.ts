// Fetching files from URLs for imports, safe from SSRF (docs/tasks/P2-10-product-import.md):
// internal addresses refused (also behind a hostname or a redirect), only http(s) without
// credentials, and size and errors limited. A local server stands in for the internet;
// it is reachable only when private addresses are explicitly allowed (tests).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RemoteFetchError, fetchRemoteFile, isBlockedAddress } from '../src/modules/media/index.ts';

let server: Server;
let origin = '';

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/file') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(Buffer.alloc(64, 1));
    } else if (request.url === '/large') {
      response.writeHead(200);
      response.end(Buffer.alloc(2_048));
    } else if (request.url === '/to-metadata') {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      response.end();
    } else if (request.url === '/to-file') {
      response.writeHead(301, { location: '/file' });
      response.end();
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// The reason a fetch was refused.
async function readProblem(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof RemoteFetchError) return error.problem;
    throw error;
  }
  throw new Error('expected a RemoteFetchError');
}

describe('blocked addresses', () => {
  it('blocks loopback, private, link-local, CGNAT, multicast and IPv4 inside IPv6', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:10.0.0.1',
      '::ffff:127.0.0.1',
      'not-an-address',
    ]) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
    for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) {
      expect(isBlockedAddress(address), address).toBe(false);
    }
  });
});

describe('fetching a URL', () => {
  it('refuses internal addresses, by IP or by name, unless tests allow them', async () => {
    expect(await readProblem(fetchRemoteFile(`${origin}/file`))).toBe('blocked_address');
    expect(
      await readProblem(fetchRemoteFile(origin.replace('127.0.0.1', 'localhost') + '/file')),
    ).toBe('blocked_address');
    expect(await readProblem(fetchRemoteFile('http://[::1]/file'))).toBe('blocked_address');
    const allowed = await fetchRemoteFile(`${origin}/file`, { allowPrivateAddresses: true });
    expect([allowed.bytes.byteLength, allowed.contentType]).toEqual([64, 'image/png']);
  });

  it('checks every redirect, and limits schemes, credentials, size and errors', async () => {
    const local = { allowPrivateAddresses: true };
    expect((await fetchRemoteFile(`${origin}/to-file`, local)).bytes.byteLength).toBe(64);
    // Even with a local origin allowed for the test, a redirect to the metadata service fails
    // without private addresses; here the address is blocked before any connection.
    expect(await readProblem(fetchRemoteFile(`${origin}/to-metadata`))).toBe('blocked_address');
    expect(await readProblem(fetchRemoteFile('file:///etc/passwd'))).toBe('invalid_url');
    expect(await readProblem(fetchRemoteFile('ftp://example.com/a.png'))).toBe('invalid_url');
    expect(await readProblem(fetchRemoteFile('http://user:secret@example.com/a.png'))).toBe(
      'invalid_url',
    );
    expect(await readProblem(fetchRemoteFile('not a url'))).toBe('invalid_url');
    expect(
      await readProblem(fetchRemoteFile(`${origin}/large`, { ...local, maxBytes: 1_024 })),
    ).toBe('too_large');
    expect(await readProblem(fetchRemoteFile(`${origin}/missing`, local))).toBe('http_error');
    expect(
      await readProblem(fetchRemoteFile(`${origin}/to-file`, { ...local, maxRedirects: 0 })),
    ).toBe('too_many_redirects');
  });
});
