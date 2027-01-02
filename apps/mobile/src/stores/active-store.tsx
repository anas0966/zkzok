/**
 * The store the tabs show (P6-03), handed down by the tabs' layout once it is known, so each
 * tab reads it without waiting again.
 * @module mobile
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { SwitcherStore } from './my-stores.ts';

const ActiveStoreContext = createContext<SwitcherStore | null>(null);

/** Props of `ActiveStoreProvider`. */
export interface ActiveStoreProviderProps {
  readonly store: SwitcherStore;
  readonly children: ReactNode;
}

/**
 * Hands the store down to the tabs.
 *
 * @param props - The store and the tabs.
 * @returns The provider.
 */
export function ActiveStoreProvider({
  store,
  children,
}: ActiveStoreProviderProps): React.JSX.Element {
  return <ActiveStoreContext value={store}>{children}</ActiveStoreContext>;
}

/**
 * Reads the store the tabs show.
 *
 * @returns The store.
 * @throws Error outside the tabs.
 */
export function useActiveStore(): SwitcherStore {
  const store = useContext(ActiveStoreContext);
  if (!store) throw new Error('useActiveStore needs the store tabs around it.');
  return store;
}
