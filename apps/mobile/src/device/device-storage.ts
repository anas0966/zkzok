/**
 * Small values kept on the device (P6-02): the phone's encrypted store (Keychain, Keystore
 * via SecureStore), or the browser's storage on the web build, where SecureStore does not run.
 * @module mobile
 */
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Reads a kept value.
 *
 * @param key - Its name.
 * @returns The value, or `null` when none is kept.
 */
export async function readDeviceValue(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return window.localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

/**
 * Keeps a value.
 *
 * @param key - Its name.
 * @param value - The value.
 * @returns Resolves once kept.
 */
export async function writeDeviceValue(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    window.localStorage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

/**
 * Forgets a value.
 *
 * @param key - Its name.
 * @returns Resolves once gone.
 */
export async function deleteDeviceValue(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    window.localStorage.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}
