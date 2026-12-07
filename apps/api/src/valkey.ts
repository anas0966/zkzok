/**
 * Valkey (Redis-compatible) client for the API.
 * @module api
 */
import { Valkey } from 'iovalkey';

/**
 * Creates a Valkey client that connects on first use and fails fast instead of queueing
 * commands while disconnected (so health checks see outages immediately).
 *
 * @param url - `redis://` or `rediss://` URL.
 * @returns The client.
 * @see closeValkeyClient - closes it.
 */
export function createValkeyClient(url: string): Valkey {
  return new Valkey(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
  });
}

/** The connection being opened for each client, shared by concurrent checks. */
const connecting = new WeakMap<Valkey, Promise<void>>();

/**
 * Makes sure the client is connected. Calls made while a connection is opening wait for
 * that same connection instead of failing (the offline queue is off on purpose).
 *
 * @param client - The client.
 * @returns Resolves once the client is ready.
 * @throws Error when the connection cannot be opened.
 * @see checkValkeyConnection - and `consumeRateLimit` build on it.
 */
export async function ensureValkeyConnected(client: Valkey): Promise<void> {
  if (client.status === 'ready') return;
  let opening = connecting.get(client);
  if (!opening) {
    opening =
      client.status === 'wait' || client.status === 'end' || client.status === 'close'
        ? client.connect()
        : new Promise<void>((resolve, reject) => {
            client.once('ready', resolve);
            client.once('error', reject);
          });
    connecting.set(client, opening);
    opening.finally(() => connecting.delete(client)).catch(() => undefined);
  }
  await opening;
}

/**
 * Sends `PING`, connecting first when needed.
 *
 * @param client - The client.
 * @returns Resolves when Valkey answered.
 * @throws Error when Valkey is unreachable.
 */
export async function checkValkeyConnection(client: Valkey): Promise<void> {
  await ensureValkeyConnected(client);
  await client.ping();
}

/**
 * Closes the connection, sending `QUIT` when connected.
 *
 * @param client - The client.
 * @returns Resolves when closed.
 */
export async function closeValkeyClient(client: Valkey): Promise<void> {
  if (client.status === 'ready') await client.quit();
  else client.disconnect();
}
