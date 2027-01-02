import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GraphqlRequestError } from '@zkzok/graphql';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { requestPhoneGraphql } from '../src/api/graphql-client.ts';
import {
  AuthFailure,
  readSessionCookie,
  readSignedInUser,
  signInWithPassword,
  signOutOfPhone,
  verifySecondFactor,
} from '../src/auth/session.ts';
import { MY_STORES } from '../src/stores/my-stores.ts';
import type * as FakeAuthModule from './auth-client-mock.ts';
import { answerWith, fakeAuthClient, refuseWith } from './auth-client-mock.ts';

jest.mock('../src/auth/auth-client.ts', () => ({
  AUTH_STORAGE_PREFIX: 'zkzok',
  authClient: jest.requireActual<typeof FakeAuthModule>('./auth-client-mock.ts').fakeAuthClient,
}));

beforeEach(() => {
  for (const call of [
    fakeAuthClient.getSession,
    fakeAuthClient.signIn.email,
    fakeAuthClient.twoFactor.verifyTotp,
    fakeAuthClient.twoFactor.verifyBackupCode,
    fakeAuthClient.signOut,
    fakeAuthClient.getCookie,
  ])
    call.mockReset();
});

describe('signing in on the phone', () => {
  it('asks for the second step when the account has one', async () => {
    fakeAuthClient.signIn.email.mockResolvedValue(answerWith({ twoFactorRedirect: true }));
    expect(await signInWithPassword(' rana@example.test ', 'secret pass')).toEqual({
      twoFactorRequired: true,
    });
    expect(fakeAuthClient.signIn.email).toHaveBeenCalledWith({
      email: 'rana@example.test',
      password: 'secret pass',
      rememberMe: true,
    });
    fakeAuthClient.signIn.email.mockResolvedValue(answerWith({ token: 't' }));
    expect(await signInWithPassword('rana@example.test', 'p')).toEqual({
      twoFactorRequired: false,
    });
  });

  it('classifies refusals as the admin does, and a lost connection as the network', async () => {
    fakeAuthClient.signIn.email.mockResolvedValue(refuseWith(401, 'INVALID_EMAIL_OR_PASSWORD'));
    await expect(signInWithPassword('a@b.test', 'x')).rejects.toMatchObject({
      kind: 'credentials',
    });
    fakeAuthClient.signIn.email.mockResolvedValue(refuseWith(403, 'EMAIL_NOT_VERIFIED'));
    await expect(signInWithPassword('a@b.test', 'x')).rejects.toMatchObject({
      code: 'EMAIL_NOT_VERIFIED',
    });
    fakeAuthClient.signIn.email.mockRejectedValue(new TypeError('Network request failed'));
    const lost = await signInWithPassword('a@b.test', 'x').catch((error: unknown) => error);
    expect(lost).toBeInstanceOf(AuthFailure);
    expect(lost).toMatchObject({ status: 0, kind: 'network' });
  });

  it('sends the app code or a backup code for the second step', async () => {
    fakeAuthClient.twoFactor.verifyTotp.mockResolvedValue(answerWith({ token: 't' }));
    fakeAuthClient.twoFactor.verifyBackupCode.mockResolvedValue(
      refuseWith(401, 'INVALID_BACKUP_CODE'),
    );
    await verifySecondFactor(' 123456 ', 'app');
    expect(fakeAuthClient.twoFactor.verifyTotp).toHaveBeenCalledWith({
      code: '123456',
      trustDevice: true,
    });
    await expect(verifySecondFactor('abc', 'backup')).rejects.toMatchObject({
      kind: 'invalidCode',
    });
  });

  it('reads who is signed in', async () => {
    fakeAuthClient.getSession.mockResolvedValue(answerWith(null));
    expect(await readSignedInUser()).toBeNull();
    const user = { id: 'u1', name: 'Rana', email: 'rana@example.test' };
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user, session: {} }));
    expect(await readSignedInUser()).toEqual(user);
  });
});

describe('signing out', () => {
  it('forgets the session on the phone even when the server cannot be reached', async () => {
    await SecureStore.setItemAsync('zkzok_cookie', 'zkzok.session_token=abc');
    await SecureStore.setItemAsync('zkzok_session_data', '{}');
    fakeAuthClient.signOut.mockRejectedValue(new TypeError('Network request failed'));
    await expect(signOutOfPhone()).rejects.toThrow('Network request failed');
    expect(await SecureStore.getItemAsync('zkzok_cookie')).toBeNull();
    expect(await SecureStore.getItemAsync('zkzok_session_data')).toBeNull();
  });
});

describe('the GraphQL client', () => {
  it("sends the phone's session and language, and reads the data", async () => {
    fakeAuthClient.getCookie.mockResolvedValue('zkzok.session_token=abc');
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
      // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
      Response.json({ data: { myStores: [] } }),
    );
    globalThis.fetch = fetchMock;
    expect(await requestPhoneGraphql(MY_STORES, 'ar')).toEqual({ myStores: [] });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://127.0.0.1:3000/graphql');
    expect(init?.headers).toMatchObject({
      cookie: 'zkzok.session_token=abc',
      'accept-language': 'ar',
    });
    expect(JSON.parse(init?.body as string)).toMatchObject({ variables: {} });
  });

  it('turns a lost connection into NETWORK, and leaves the cookie to the browser on the web', async () => {
    globalThis.fetch = jest.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'));
    fakeAuthClient.getCookie.mockResolvedValue('');
    await expect(requestPhoneGraphql(MY_STORES, 'en')).rejects.toEqual(
      new GraphqlRequestError('NETWORK'),
    );
    fakeAuthClient.getCookie.mockClear();
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      expect(await readSessionCookie()).toBe('');
      expect(fakeAuthClient.getCookie).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});
