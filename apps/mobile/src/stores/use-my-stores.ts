/**
 * The person's open stores, as the switcher and the store screen read them (P6-02).
 * @module mobile
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import { requestPhoneGraphql } from '../api/graphql-client.ts';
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
