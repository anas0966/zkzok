/**
 * The session in the server-state cache: one query every screen and route guard shares.
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import { fetchSession, type SessionUser } from './auth.ts';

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
