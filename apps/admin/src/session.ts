/**
 * The session in the server-state cache: one query every screen and route guard shares.
 * @module admin
 */
import {
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { fetchSession, signOut, type SessionUser } from './auth.ts';
import { ACCOUNTS_QUERY_KEY, fetchMyAccounts } from './roles-api.ts';
import { fetchMyStores, type SetupStore } from './setup-api.ts';

/** Cache key of the current session. */
export const SESSION_QUERY_KEY = ['session'] as const;

/**
 * How long the session, accounts and stores are reused before asking the server again, in
 * milliseconds (route guards and screens share the same reads).
 */
export const SESSION_STALE_MS = 30_000;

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
 * The person's stores as every guard and screen reads them: one definition, so a screen
 * reuses what its guard just read instead of asking again (P1-11).
 */
export const MY_STORES_QUERY = queryOptions({
  queryKey: STORES_QUERY_KEY,
  queryFn: fetchMyStores,
  staleTime: SESSION_STALE_MS,
});

/** The person's accounts, shared the same way as `MY_STORES_QUERY`. */
export const MY_ACCOUNTS_QUERY = queryOptions({
  queryKey: ACCOUNTS_QUERY_KEY,
  queryFn: fetchMyAccounts,
  staleTime: SESSION_STALE_MS,
});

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
    return await queryClient.query(MY_STORES_QUERY);
  } catch {
    return null;
  }
}

/** Guest pages: no session to read there, so the signed-in reads are not started. */
const GUEST_PATHS =
  /^\/(sign-in|sign-up|verify-email|forgot-password|reset-password|invite)(\/|$)/u;

/**
 * Starts the reads every signed-in screen needs, the session, the stores and the accounts,
 * all at once (P2-13). The entry calls it before the first render, alongside the language's
 * messages, and the admin's route guard calls it again: both share the same requests through
 * the cache, so the guard finds them already on their way. Guest pages skip it.
 *
 * @param queryClient - The app's query client.
 * @param path - The page's path.
 * @returns Nothing; failures read as signed out (the guard decides).
 * @see readCachedSession - the session.
 * @see readCachedStores - the stores.
 */
export function startSignedInReads(queryClient: QueryClient, path: string): void {
  if (GUEST_PATHS.test(path)) return;
  void readCachedSession(queryClient);
  void readCachedStores(queryClient);
  void queryClient.query(MY_ACCOUNTS_QUERY).catch(() => undefined);
}

/**
 * Logging out: ends the session on the server, clears the cached session and returns to the
 * sign-in screen. Shared by the desktop header and the phone's "More" page.
 *
 * @returns The mutation; `mutate()` logs out, `isPending` while it runs.
 * @see signOut - the request.
 */
export function useSignOut(): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: signOut,
    onSettled: async () => {
      queryClient.setQueryData(SESSION_QUERY_KEY, null);
      await navigate({ to: '/sign-in' });
    },
  });
}
