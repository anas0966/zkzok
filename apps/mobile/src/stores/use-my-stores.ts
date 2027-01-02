/**
 * The person's open stores, as the switcher reads them (P6-02), and the chosen one (P6-03).
 * @module mobile
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import { requestPhoneGraphql } from '../api/graphql-client.ts';
import { useChosenStoreId } from '../auth/use-phone-session.ts';
import { MY_STORES, listOpenStores, type SwitcherStore } from './my-stores.ts';

/** Cache key of the person's stores. */
export const MY_STORES_KEY = ['my-stores'] as const;

/**
 * Reads the person's open stores (archived ones left out).
 *
 * @returns The query.
 * @see listOpenStores - which stores are offered.
 */
export function useMyStores(): UseQueryResult<readonly SwitcherStore[]> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: MY_STORES_KEY,
    queryFn: async () => listOpenStores((await requestPhoneGraphql(MY_STORES, locale)).myStores),
  });
}

/** The chosen store, or why it is not there. */
export type CurrentStore =
  | { readonly state: 'loading' }
  | { readonly state: 'gone' }
  | { readonly state: 'failed'; readonly retry: () => void }
  | { readonly state: 'ready'; readonly store: SwitcherStore };

/**
 * Finds the chosen store among the person's stores: still loading, failed to load, gone (no
 * longer theirs, or none chosen), or ready.
 *
 * @returns The current store.
 * @see useChosenStoreId - the choice kept on the phone.
 */
export function useCurrentStore(): CurrentStore {
  const chosen = useChosenStoreId();
  const stores = useMyStores();
  if (stores.isError) {
    return {
      state: 'failed',
      retry: () => {
        void stores.refetch();
      },
    };
  }
  if (!chosen.isSuccess || !stores.isSuccess) return { state: 'loading' };
  const store = stores.data.find((candidate) => candidate.id === chosen.data);
  return store ? { state: 'ready', store } : { state: 'gone' };
}
