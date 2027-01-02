/**
 * Serves the phone app's web build for the end-to-end tests (P6-02, ADR-0037): the files from
 * `dist/` (any unknown path gets the app, which routes itself), and `/api/*` passed to the API
 * the way a phone sends it: no browser origin, the app's own in `expo-origin`. The tests thus
 * sign in against the real API as the phone does. Local and CI use only, never deployed.
 * @module mobile
 */
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

/** Where it listens. */
const PORT = 4360;
/** The API it passes `/api/*` to. */
const API_URL = 'http://127.0.0.1:3000';
/** The built app. */
const DIST = resolve(import.meta.dirname, '..', 'dist');
/** The phone app's origin (`MOBILE_APP_ORIGIN` on the server). */
const APP_ORIGIN = 'zkzok://';
/** Content types of the files the build holds. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
};
/** Request headers the browser sets that a phone does not send. */
const BROWSER_ONLY_HEADERS = new Set(['host', 'origin', 'referer', 'connection', 'content-length']);

/**
 * Reads a request's body.
 *
 * @param request - The request.
 * @returns Its bytes.
 */
async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/**
 * Passes an `/api` request to the API as the phone would send it, and its answer back.
 *
 * @param request - The browser's request.
 * @param response - The answer to write.
 * @returns Resolves once answered.
 */
async function sendToApi(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const headers = new Headers({ 'expo-origin': APP_ORIGIN });
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined && !BROWSER_ONLY_HEADERS.has(name)) {
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
  }
  const body =
    request.method === 'GET' || request.method === 'HEAD' ? undefined : await readBody(request);
  const answer = await fetch(`${API_URL}${(request.url ?? '/').replace(/^\/api/u, '')}`, {
    method: request.method ?? 'GET',
    headers,
    ...(body ? { body: new Uint8Array(body) } : {}),
  });
  const cookies = answer.headers.getSetCookie();
  answer.headers.forEach((value, name) => {
    if (name !== 'set-cookie' && name !== 'content-encoding' && name !== 'content-length') {
      response.setHeader(name, value);
    }
  });
  if (cookies.length > 0) response.setHeader('set-cookie', cookies);
  response.writeHead(answer.status).end(Buffer.from(await answer.arrayBuffer()));
}

/**
 * Serves a file of the build, or the app for a path it routes itself.
 *
 * @param path - The requested path.
 * @param response - The answer to write.
 * @returns Resolves once answered.
 */
async function sendBuiltFile(path: string, response: ServerResponse): Promise<void> {
  const file = normalize(join(DIST, decodeURIComponent(path.split('?')[0] ?? '/')));
  const inside = file.startsWith(DIST) && extname(file) !== '';
  const target = inside ? file : join(DIST, 'index.html');
  try {
    const content = await readFile(target);
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(target)] ?? 'application/octet-stream',
    });
    response.end(content);
  } catch {
    response.writeHead(404).end();
  }
}

createServer((request, response) => {
  const path = request.url ?? '/';
  const handled = path.startsWith('/api/')
    ? sendToApi(request, response)
    : sendBuiltFile(path, response);
  handled.catch(() => {
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
}).listen(PORT, '127.0.0.1');
