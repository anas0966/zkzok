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

/**
 * Sends `PING`, connecting first when needed.
 *
 * @param client - The client.
 * @returns Resolves when Valkey answered.
 * @throws Error when Valkey is unreachable.
 */
export async function checkValkeyConnection(client: Valkey): Promise<void> {
  if (client.status === 'wait' || client.status === 'end') await client.connect();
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
