/**
 * The session and the chosen store as the screens read them, and signing out (P6-02).
 * @module mobile
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { clearChosenStore, readChosenStoreId } from '../stores/chosen-store.ts';
import { readSignedInUser, signOutOfPhone, type PhoneUser } from './session.ts';

/** Cache keys of the session and the chosen store. */
export const SESSION_KEYS = { user: ['session'], chosenStore: ['chosen-store'] } as const;

/**
 * Reads who is signed in on this phone.
 *
 * @returns The query; `data` is `null` when signed out.
 * @see readSignedInUser - the request.
 */
export function usePhoneUser(): UseQueryResult<PhoneUser | null> {
  return useQuery({ queryKey: SESSION_KEYS.user, queryFn: readSignedInUser });
}

/**
 * Reads the store the app opens in.
 *
 * @returns The query; `data` is `null` when none was chosen.
 * @see readChosenStoreId - the kept choice.
 */
export function useChosenStoreId(): UseQueryResult<string | null> {
  return useQuery({ queryKey: SESSION_KEYS.chosenStore, queryFn: readChosenStoreId });
}

/**
 * Reads the session afresh once sign-in has opened it, before the app moves on: an
 * invalidated read would only refresh once a screen shows it, and the start screen would
 * first see the cached "signed out".
 *
 * @returns The function that reads it.
 * @see readSignedInUser - the request.
 */
export function useRefreshSession(): () => Promise<void> {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.query({
      queryKey: SESSION_KEYS.user,
      queryFn: readSignedInUser,
      staleTime: 0,
    });
  };
}

/**
 * Signs out: the session ends and is forgotten, with the chosen store and every cached read,
 * then the sign-in screen opens.
 *
 * @returns The mutation; `mutate()` signs out.
 * @see signOutOfPhone - ends the session.
 */
export function usePhoneSignOut(): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async () => {
      try {
        await signOutOfPhone();
      } finally {
        await clearChosenStore();
        queryClient.clear();
      }
    },
    onSettled: () => {
      router.replace('/sign-in');
    },
  });
}
