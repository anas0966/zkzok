import './screen-mocks.ts';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { I18nManager } from 'react-native';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';
import { answerApi } from './api-mock.ts';
import { openApp } from './app-router.tsx';
import { answerWith, fakeAuthClient, refuseWith } from './auth-client-mock.ts';

const en = MOBILE_CATALOGS.en;
const ar = MOBILE_CATALOGS.ar;
const USER = { id: 'u1', name: 'Rana', email: 'rana@example.test' };
const TRIAL_END = new Date(Date.now() + 6 * 86_400_000 - 60_000).toISOString();
const STORES = [
  {
    id: 's1',
    name: 'Urban Threads',
    storefrontUrl: 'https://urbanthreads.com',
    country: 'JO',
    archivedAt: null,
    trialEndsAt: null,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: [
      { area: 'orders', level: 'edit', export: true },
      { area: 'products', level: 'edit', export: true },
    ],
  },
  {
    id: 's2',
    name: 'Outlet KSA',
    storefrontUrl: 'https://outlet.sa',
    country: 'SA',
    archivedAt: null,
    trialEndsAt: TRIAL_END,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: [
      { area: 'orders', level: 'edit', export: true },
      { area: 'products', level: 'edit', export: true },
    ],
  },
  {
    id: 's3',
    name: 'Home Goods',
    storefrontUrl: 'https://homegoods.ae',
    country: 'AE',
    archivedAt: null,
    trialEndsAt: null,
    lockReason: 'unpaid',
    defaultCurrency: 'JOD',
    permissions: [
      { area: 'orders', level: 'edit', export: true },
      { area: 'products', level: 'edit', export: true },
    ],
  },
  {
    id: 's4',
    name: 'Old Shop',
    storefrontUrl: 'https://old.shop',
    country: 'JO',
    archivedAt: '2026-01-01T00:00:00Z',
    trialEndsAt: null,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: [
      { area: 'orders', level: 'edit', export: true },
      { area: 'products', level: 'edit', export: true },
    ],
  },
];

/** A store's home with nothing sold and nothing waiting. */
const QUIET_HOME = {
  MobileStoreSales: { storeSales: [] },
  MobileStoreOrderWork: {
    storeOrders: { counts: { toConfirm: 0, unpaid: 0, unfulfilled: 0 }, items: [] },
    storeReturns: { counts: { requested: 0 } },
  },
  MobileStoreLowStock: { storeLowStock: { count: 0, locationName: null } },
};

/**
 * Answers every GraphQL request with the stores and a quiet home, or fails the way asked.
 *
 * @param stores - The person's stores, or an error to throw.
 */
function answerStores(stores: readonly unknown[] | Error): void {
  answerApi({
    ...QUIET_HOME,
    MobileStores: stores instanceof Error ? stores : { myStores: stores },
  });
}

/**
 * Finds the home's store button, named by the store.
 *
 * @param store - The store's name.
 * @returns The button.
 */
async function findStoreSwitch(store: string): Promise<ReturnType<typeof screen.getByRole>> {
  return screen.findByRole('button', { name: new RegExp(`${store}$`, 'u') });
}

beforeEach(async () => {
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => undefined);
  fakeAuthClient.getSession.mockResolvedValue(answerWith(null));
  fakeAuthClient.signOut.mockResolvedValue(answerWith({ success: true }));
  fakeAuthClient.getCookie.mockResolvedValue('zkzok.session_token=abc');
  await SecureStore.deleteItemAsync('zkzok.storeId');
  answerStores(STORES);
});

describe('signing in on the phone', () => {
  it('opens sign-in in Arabic, mirrored, when signed out', async () => {
    await openApp('/', 'ar');
    expect(
      await screen.findByRole('header', { name: ar['mobile.auth.signIn.title'] }),
    ).toBeOnTheScreen();
    expect(I18nManager.forceRTL).toHaveBeenCalledWith(true);
  });

  it('signs in, lists the open stores with their standing, opens one and signs out', async () => {
    const view = await openApp('/sign-in');
    fakeAuthClient.signIn.email.mockResolvedValue(answerWith({ token: 't' }));
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    await fireEvent.changeText(screen.getByLabelText(en['mobile.auth.email']), 'rana@example.test');
    await fireEvent.changeText(screen.getByLabelText(en['mobile.auth.password']), 'secret pass');
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.signIn.submit'] }));

    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
    expect(view).toHavePathname('/stores');
    expect(screen.getByText('urbanthreads.com · JO')).toBeOnTheScreen();
    expect(screen.getByText('Trial · 6 days left')).toBeOnTheScreen();
    expect(screen.getByText(en['mobile.stores.locked'])).toBeOnTheScreen();
    expect(screen.queryByText('Old Shop')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: /Urban Threads/u }));
    expect(await findStoreSwitch('Urban Threads')).toBeOnTheScreen();
    expect(view).toHavePathname('/home');
    expect(await SecureStore.getItemAsync('zkzok.storeId')).toBe('s1');

    await fireEvent.press(screen.getByText(en['mobile.tabs.more']));
    await fireEvent.press(
      await screen.findByRole('button', { name: en['mobile.session.signOut'] }),
    );
    fakeAuthClient.getSession.mockResolvedValue(answerWith(null));
    expect(
      await screen.findByRole('header', { name: en['mobile.auth.signIn.title'] }),
    ).toBeOnTheScreen();
    expect(fakeAuthClient.signOut).toHaveBeenCalled();
    expect(await SecureStore.getItemAsync('zkzok.storeId')).toBeNull();
  });

  it('takes the second step with the app code, then a backup code after a wrong one', async () => {
    await openApp('/sign-in');
    fakeAuthClient.signIn.email.mockResolvedValue(answerWith({ twoFactorRedirect: true }));
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.signIn.submit'] }));
    expect(
      await screen.findByRole('header', { name: en['mobile.auth.twoFactor.title'] }),
    ).toBeOnTheScreen();

    fakeAuthClient.twoFactor.verifyTotp.mockResolvedValue(refuseWith(401, 'INVALID_CODE'));
    await fireEvent.changeText(screen.getByLabelText(en['mobile.auth.twoFactor.code']), '000000');
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.twoFactor.submit'] }));
    expect(await screen.findByText(en['mobile.auth.error.invalidCode'])).toBeOnTheScreen();

    await fireEvent.press(
      screen.getByRole('button', { name: en['mobile.auth.twoFactor.useBackup'] }),
    );
    expect(screen.queryByText(en['mobile.auth.error.invalidCode'])).toBeNull();
    fakeAuthClient.twoFactor.verifyBackupCode.mockResolvedValue(answerWith({ token: 't' }));
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    await fireEvent.changeText(
      screen.getByLabelText(en['mobile.auth.twoFactor.backupCode']),
      'abcde-fghij',
    );
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.twoFactor.submit'] }));
    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
    expect(fakeAuthClient.twoFactor.verifyBackupCode).toHaveBeenCalledWith({
      code: 'abcde-fghij',
      trustDevice: true,
    });
  });

  it('sends an expired second step back to sign-in', async () => {
    await openApp('/two-factor');
    fakeAuthClient.twoFactor.verifyTotp.mockResolvedValue(
      refuseWith(401, 'INVALID_TWO_FACTOR_COOKIE'),
    );
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.twoFactor.submit'] }));
    expect(await screen.findByText(en['mobile.auth.error.challengeExpired'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.signIn.submit'] }));
    expect(
      await screen.findByRole('header', { name: en['mobile.auth.signIn.title'] }),
    ).toBeOnTheScreen();
  });

  it('words wrong credentials and an unconfirmed email, and opens the web for the rest', async () => {
    await openApp('/sign-in');
    fakeAuthClient.signIn.email.mockResolvedValue(refuseWith(401, 'INVALID_EMAIL_OR_PASSWORD'));
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.auth.signIn.submit'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      new RegExp(en['mobile.auth.error.credentials'], 'u'),
    );
    fakeAuthClient.signIn.email.mockResolvedValue(refuseWith(403, 'EMAIL_NOT_VERIFIED'));
    await fireEvent(screen.getByLabelText(en['mobile.auth.password']), 'submitEditing');
    expect(await screen.findByText(en['mobile.auth.signIn.emailNotVerified'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('link', { name: en['mobile.auth.signIn.forgot'] }));
    await fireEvent.press(screen.getByRole('link', { name: en['mobile.auth.signIn.newHere'] }));
    expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:4320/forgot-password');
    expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:4320/sign-up');
  });
});

describe('the store switcher', () => {
  it('opens the chosen store at start, and returns to the switcher when it is no longer theirs', async () => {
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    await SecureStore.setItemAsync('zkzok.storeId', 's2');
    await openApp('/');
    await fireEvent.press(await findStoreSwitch('Outlet KSA'));
    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
  });

  it('forgets a chosen store that is gone', async () => {
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    await SecureStore.setItemAsync('zkzok.storeId', 'gone');
    await openApp('/home');
    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
    expect(await SecureStore.getItemAsync('zkzok.storeId')).toBeNull();
  });

  it('says when there is no store, offers a new one on the web, and retries a failed read', async () => {
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    answerStores([]);
    await openApp('/stores');
    expect(await screen.findByText(en['mobile.stores.empty'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('link', { name: en['mobile.stores.add'] }));
    expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:4320/setup');
  });

  it('retries the stores after a failed read', async () => {
    fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
    answerStores(new TypeError('offline'));
    await openApp('/stores');
    expect(
      await screen.findByText(en['mobile.stores.failed'], {}, { timeout: 4000 }),
    ).toBeOnTheScreen();
    answerStores(STORES);
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.stores.retry'] }));
    expect(await screen.findByText('Urban Threads')).toBeOnTheScreen();
  });

  it('offers a retry when the session cannot be read at start', async () => {
    fakeAuthClient.getSession.mockRejectedValue(new TypeError('offline'));
    await openApp('/');
    expect(
      await screen.findByText(en['mobile.auth.error.network'], {}, { timeout: 4000 }),
    ).toBeOnTheScreen();
    fakeAuthClient.getSession.mockResolvedValue(answerWith(null));
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.stores.retry'] }));
    expect(
      await screen.findByRole('header', { name: en['mobile.auth.signIn.title'] }),
    ).toBeOnTheScreen();
  });
});
