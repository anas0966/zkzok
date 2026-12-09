/**
 * The account and store the admin is working in (the account and store switchers, P1-08).
 * The choice is a view preference kept in the browser; the API checks access on every
 * request regardless.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { ACCOUNTS_QUERY_KEY, fetchMyAccounts, type AccountRef } from './roles-api.ts';

/** Browser storage keys of the choices. */
const STORAGE_KEYS = { account: 'zkzok.accountId', store: 'zkzok.storeId' } as const;

/** Which choice. */
type ChoiceKind = keyof typeof STORAGE_KEYS;

/** Choices made while storage is unavailable. */
const memory: Record<ChoiceKind, string | null> = { account: null, store: null };

/** Who re-renders when a choice changes. */
const listeners = new Set<() => void>();

/**
 * Reads a saved choice; storage may be unavailable (private windows), which reads as none.
 *
 * @param kind - Account or store.
 * @returns The saved id, or `null`.
 */
function readSavedChoice(kind: ChoiceKind): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEYS[kind]);
  } catch {
    return null;
  }
}

/**
 * Saves a choice and tells every subscriber.
 *
 * @param kind - Account or store.
 * @param id - The chosen id.
 * @returns Nothing.
 */
function saveChoice(kind: ChoiceKind, id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS[kind], id);
  } catch {
    // Kept for this page only when storage is unavailable.
  }
  memory[kind] = id;
  for (const notifyChange of listeners) notifyChange();
}

/**
 * Subscribes to choice changes (for `useSyncExternalStore`).
 *
 * @param notifyChange - Called after each change.
 * @returns The unsubscribe function.
 */
function subscribeToChoices(notifyChange: () => void): () => void {
  listeners.add(notifyChange);
  return () => {
    listeners.delete(notifyChange);
  };
}

/**
 * Makes an account the current one (account switcher).
 *
 * @param accountId - The account.
 * @returns Nothing.
 */
export function chooseCurrentAccount(accountId: string): void {
  saveChoice('account', accountId);
}

/**
 * Makes a store the current one (store switcher, "Open admin").
 *
 * @param storeId - The store.
 * @returns Nothing.
 */
export function chooseCurrentStore(storeId: string): void {
  saveChoice('store', storeId);
}

/**
 * Reads the saved current store outside React (route guards).
 *
 * @returns The saved store id, or `null`.
 * @see chooseCurrentStore - saves it.
 */
export function readCurrentStoreChoice(): string | null {
  return readSavedChoice('store') ?? memory.store;
}

/**
 * Reads a choice and re-renders when it changes.
 *
 * @param kind - Account or store.
 * @returns The saved id, or `null`.
 */
function useSavedChoice(kind: ChoiceKind): string | null {
  return useSyncExternalStore(
    subscribeToChoices,
    () => readSavedChoice(kind) ?? memory[kind],
    () => null,
  );
}

/** The person's accounts and the one in use. */
export interface CurrentAccount {
  /** The account in use: the saved one while it is still theirs, otherwise the first. */
  readonly account: AccountRef | undefined;
  readonly accounts: readonly AccountRef[];
  readonly isPending: boolean;
}

/**
 * Reads the account the admin is working in.
 *
 * @returns The current account, all accounts, and whether they are still loading.
 * @see chooseCurrentAccount - changes it.
 */
export function useCurrentAccount(): CurrentAccount {
  const accounts = useQuery({ queryKey: ACCOUNTS_QUERY_KEY, queryFn: fetchMyAccounts });
  const saved = useSavedChoice('account');
  const list = accounts.data ?? [];
  return {
    account: list.find((account) => account.id === saved) ?? list[0],
    accounts: list,
    isPending: accounts.isPending,
  };
}

/**
 * Reads the store the admin is working in, among the given ones.
 *
 * @param storeIds - The stores to choose from (the current account's, not archived).
 * @returns The saved store while it is among them, otherwise the first, or `undefined`.
 * @see chooseCurrentStore - changes it.
 */
export function useCurrentStoreId(storeIds: readonly string[]): string | undefined {
  const saved = useSavedChoice('store');
  return storeIds.find((id) => id === saved) ?? storeIds[0];
}
