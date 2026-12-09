/**
 * The session in the server-state cache: one query every screen and route guard shares.
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import { fetchSession, type SessionUser } from './auth.ts';
import { fetchMyStores, type SetupStore } from './setup-api.ts';

/** Cache key of the current session. */
export const SESSION_QUERY_KEY = ['session'] as const;

/** How long a read session is reused before asking the server again, in milliseconds. */
const SESSION_STALE_MS = 30_000;

/**
 * Reads the session through the cache. An unreachable server counts as signed out, so the
 * admin falls back to the sign-in screen (which then reports the connection problem).
 *
 * @param queryClient - The app's query client.
 * @returns The signed-in user, or `null`.
 * @see fetchSession - the request.
 */
export async function readCachedSession(queryClient: QueryClient): Promise<SessionUser | null> {
  try {
    return await queryClient.query({
      queryKey: SESSION_QUERY_KEY,
      queryFn: fetchSession,
      staleTime: SESSION_STALE_MS,
    });
  } catch {
    return null;
  }
}

/** Cache key of the signed-in person's stores. */
export const STORES_QUERY_KEY = ['stores'] as const;

/**
 * Reads the person's stores through the cache, for the route guards. A failure (server
 * unreachable) reads as `null`, so the guard does not send anyone in circles.
 *
 * @param queryClient - The app's query client.
 * @returns The stores, or `null` when they could not be read.
 * @see fetchMyStores - the request.
 */
export async function readCachedStores(
  queryClient: QueryClient,
): Promise<readonly SetupStore[] | null> {
  try {
    return await queryClient.query({
      queryKey: STORES_QUERY_KEY,
      queryFn: fetchMyStores,
      staleTime: SESSION_STALE_MS,
    });
  } catch {
    return null;
  }
}
