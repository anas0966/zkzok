/**
 * The mocks the screens' tests share: the phone's language, links to the web, and the identity
 * client. Imported first, so the app's modules load with them in place.
 * @module mobile
 */
import { jest } from '@jest/globals';
import type * as FakeAuthModule from './auth-client-mock.ts';

jest.mock('expo-localization', () => ({ getLocales: jest.fn() }));
jest.mock('expo-linking', () => ({
  ...jest.requireActual<object>('expo-linking'),
  openURL: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../src/auth/auth-client.ts', () => ({
  AUTH_STORAGE_PREFIX: 'zkzok',
  authClient: jest.requireActual<typeof FakeAuthModule>('./auth-client-mock.ts').fakeAuthClient,
}));
