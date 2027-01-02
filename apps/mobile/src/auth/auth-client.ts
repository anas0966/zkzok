/**
 * The phone's Better Auth client (P6-02, ADR-0037): the Expo plugin keeps the session cookie
 * in SecureStore and sends it, with the app's origin (`zkzok://`), on every identity request;
 * on the web build the browser keeps it. The two-factor plugin adds the second step.
 * @module mobile
 */
import { expoClient } from '@better-auth/expo/client';
import { twoFactorClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { readApiUrl } from '../api/addresses.ts';

/** The prefix of what the client keeps on the device (`zkzok_cookie`, `zkzok_session_data`). */
export const AUTH_STORAGE_PREFIX = 'zkzok';

/**
 * Builds the identity client for the API's `/auth` routes. On a phone the Expo plugin carries
 * the session (it turns the platform's own cookies off); on the web build the browser does, so
 * the plugin is left out there.
 *
 * @returns The client.
 * @see readApiUrl - the API's address.
 */
function createMobileAuthClient() {
  const phone = expoClient({
    scheme: 'zkzok',
    storagePrefix: AUTH_STORAGE_PREFIX,
    cookiePrefix: 'zkzok',
    storage: SecureStore,
  });
  return createAuthClient({
    baseURL: `${readApiUrl()}/auth`,
    plugins: Platform.OS === 'web' ? [twoFactorClient()] : [phone, twoFactorClient()],
  });
}

/** The app's one identity client. */
export const authClient = createMobileAuthClient();
