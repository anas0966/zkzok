/**
 * The store the app opens in, kept on the device (P6-02).
 * @module mobile
 */
import { deleteDeviceValue, readDeviceValue, writeDeviceValue } from '../device/device-storage.ts';

/** Where the choice is kept. */
const CHOSEN_STORE_KEY = 'zkzok.storeId';

/**
 * Reads the chosen store.
 *
 * @returns Its id, or `null` when none was chosen.
 */
export function readChosenStoreId(): Promise<string | null> {
  return readDeviceValue(CHOSEN_STORE_KEY);
}

/**
 * Keeps the chosen store for the next start.
 *
 * @param storeId - The store.
 * @returns Resolves once kept.
 */
export function saveChosenStoreId(storeId: string): Promise<void> {
  return writeDeviceValue(CHOSEN_STORE_KEY, storeId);
}

/**
 * Forgets the chosen store (signing out, or a store that is no longer the person's).
 *
 * @returns Resolves once forgotten.
 */
export function clearChosenStore(): Promise<void> {
  return deleteDeviceValue(CHOSEN_STORE_KEY);
}
