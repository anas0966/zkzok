/**
 * The app's request cache (TanStack Query, as the admin): reads are kept a minute and retried
 * once; a screen reloads on demand.
 * @module mobile
 */
import { QueryClient } from '@tanstack/react-query';

/**
 * Builds the cache for one app run.
 *
 * @returns The query client.
 */
export function createPhoneQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 }, mutations: { retry: false } },
  });
}
