/**
 * Where the app reaches the API and the web admin (P6-02). A phone uses the addresses set at
 * build time; the web build goes through `/api` on its own origin, as the admin does.
 * @module mobile
 */
import { Platform } from 'react-native';

/** The API on a developer's machine, when no address was set at build time. */
const LOCAL_API_URL = 'http://127.0.0.1:3000';
/** The web admin on a developer's machine. */
const LOCAL_ADMIN_URL = 'http://127.0.0.1:4320';

/**
 * Gives the API's address, without a trailing slash.
 *
 * @returns E.g. `https://api.zkzok.com`, or `<origin>/api` on the web build.
 */
export function readApiUrl(): string {
  if (Platform.OS === 'web') return `${window.location.origin}/api`;
  return (process.env.EXPO_PUBLIC_API_URL ?? LOCAL_API_URL).replace(/\/$/u, '');
}

/**
 * Gives the address of a web admin page, for what the phone leaves to it.
 *
 * @param path - The page, e.g. `/sign-up`.
 * @returns The full address.
 */
export function buildAdminUrl(path: string): string {
  return `${(process.env.EXPO_PUBLIC_ADMIN_URL ?? LOCAL_ADMIN_URL).replace(/\/$/u, '')}${path}`;
}
