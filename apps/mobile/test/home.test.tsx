/**
 * The store's tabs (P6-03): the home's figures, what waits, the latest orders, the period,
 * a role without orders, a failed read, and More.
 */
import './screen-mocks.ts';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { I18nManager } from 'react-native';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';
import { answerApi, apiRequests, type FakeAnswer } from './api-mock.ts';
import { openApp } from './app-router.tsx';
import { answerWith, fakeAuthClient } from './auth-client-mock.ts';

const en = MOBILE_CATALOGS.en;
const ar = MOBILE_CATALOGS.ar;
const USER = { id: 'u1', name: 'Rana Odeh', email: 'rana@example.test' };

/**
 * Builds the person's store with their grants.
 *
 * @param areas - The areas they may see.
 * @returns The store, as the switcher reads it.
 */
function storeSeeing(areas: readonly string[]): Record<string, unknown> {
  return {
    id: 's1',
    name: 'Urban Threads',
    storefrontUrl: 'https://urbanthreads.com',
    country: 'JO',
    archivedAt: null,
    trialEndsAt: null,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: areas.map((area) => ({ area, level: 'view', export: false })),
  };
}

/** A busy store's home. */
const BUSY_HOME: Record<string, FakeAnswer> = {
  MobileStores: {
    myStores: [
      storeSeeing(['orders', 'products']),
      { ...storeSeeing([]), id: 's2', name: 'Outlet' },
    ],
  },
  MobileStoreSales: {
    storeSales: [
      {
        currency: 'USD',
        orders: 1,
        sales: 12_000,
        previousOrders: 0,
        previousSales: 0,
        series: [0, 12_000],
      },
      {
        currency: 'JOD',
        orders: 4,
        sales: 100_000,
        previousOrders: 5,
        previousSales: 80_000,
        series: [20_000, 80_000],
      },
    ],
  },
  MobileStoreOrderWork: {
    storeOrders: {
      counts: { toConfirm: 1, unpaid: 0, unfulfilled: 8 },
      items: [
        {
          id: 'o1',
          number: 1042,
          customerName: 'Ahmad Saleh',
          total: 128_000,
          currency: 'JOD',
          paymentStatus: 'paid',
          fulfillmentStatus: 'unfulfilled',
          createdAt: '2027-01-02T08:00:00Z',
        },
      ],
    },
    storeReturns: { counts: { requested: 2 } },
  },
  MobileStoreLowStock: { storeLowStock: { count: 3, locationName: 'Amman Central' } },
};

/**
 * Replaces `{name}` placeholders in a message, for the plain ones the test reads.
 *
 * @param message - The message.
 * @param values - The values.
 * @returns The text.
 */
function fill(message: string, values: Readonly<Record<string, string>>): RegExp {
  const text = message.replace(
    /\{(\w+)\}/gu,
    (_match, key: string) => `.?${(values[key] ?? '').replace(/[$()*+.?[\\\]^{|}]/gu, '\\$&')}.?`,
  );
  return new RegExp(text, 'u');
}

beforeEach(async () => {
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => undefined);
  fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
  fakeAuthClient.signOut.mockResolvedValue(answerWith({ success: true }));
  await SecureStore.setItemAsync('zkzok.storeId', 's1');
  answerApi(BUSY_HOME);
});

describe('the store’s home', () => {
  it('shows the figures in the store’s currency, what waits, and the latest orders', async () => {
    await openApp('/home');
    // The sales show in their card and over the chart.
    expect(
      await screen.findAllByText(formatMinorAmount('en', 100_000, 'JOD'), {}, { timeout: 3000 }),
    ).toHaveLength(2);
    expect(screen.getByRole('header', { name: /Rana/u })).toBeOnTheScreen();
    // Sales up 25 %, orders down 20 %; the average from 16.000 to 25.000.
    expect(screen.getByText('+25%')).toBeOnTheScreen();
    expect(screen.getByText('-20%')).toBeOnTheScreen();
    expect(screen.getByText(formatMinorAmount('en', 25_000, 'JOD'))).toBeOnTheScreen();
    expect(
      screen.getByText(
        fill(en['mobile.home.otherCurrencies'], {
          amounts: formatMinorAmount('en', 12_000, 'USD'),
        }),
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole('image', { name: /Sales per hour today/u })).toBeOnTheScreen();

    expect(screen.getByText('1 order to confirm')).toBeOnTheScreen();
    expect(screen.getByText('8 orders to fulfill')).toBeOnTheScreen();
    expect(screen.getByText('2 return requests')).toBeOnTheScreen();
    expect(screen.getByText('3 products low in stock')).toBeOnTheScreen();
    expect(screen.getByText('Amman Central')).toBeOnTheScreen();
    expect(screen.queryByText(/not paid yet/u)).toBeNull();
    expect(screen.getByText('4 tasks')).toBeOnTheScreen();

    expect(screen.getByText(/#.?1042.? · .?Ahmad Saleh/u)).toBeOnTheScreen();
    expect(screen.getByText(formatMinorAmount('en', 128_000, 'JOD'))).toBeOnTheScreen();
    expect(screen.getByText(/· Paid$/u)).toBeOnTheScreen();
  });

  it('asks for the chosen period in the phone’s time zone', async () => {
    await openApp('/home');
    await screen.findByText('+25%', {}, { timeout: 3000 });
    await fireEvent.press(screen.getByRole('tab', { name: en['mobile.home.period.week'] }));
    expect(await screen.findByRole('image', { name: /Sales per day/u })).toBeOnTheScreen();
    const sales = apiRequests.filter((request) => request.name === 'MobileStoreSales');
    expect(sales.map((request) => request.variables['period'])).toEqual(['today', 'week']);
    expect(sales[0]?.variables['timeZone']).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('hides sales and orders from a role without them, and asks only for what it may see', async () => {
    answerApi({ ...BUSY_HOME, MobileStores: { myStores: [storeSeeing(['products'])] } });
    await openApp('/home');
    expect(
      await screen.findByText(en['mobile.home.noOrders'], {}, { timeout: 3000 }),
    ).toBeOnTheScreen();
    expect(await screen.findByText('3 products low in stock')).toBeOnTheScreen();
    expect(screen.queryByText(en['mobile.home.recent.title'])).toBeNull();
    expect(apiRequests.map((request) => request.name)).not.toContain('MobileStoreSales');
    expect(apiRequests.map((request) => request.name)).not.toContain('MobileStoreOrderWork');
  });

  it('says so when a read fails, and tries again', async () => {
    answerApi({ ...BUSY_HOME, MobileStoreLowStock: new TypeError('offline') });
    await openApp('/home');
    expect(
      await screen.findByText(en['mobile.home.failed'], {}, { timeout: 4000 }),
    ).toBeOnTheScreen();
    answerApi({ ...BUSY_HOME, MobileStoreOrderWork: BUSY_HOME['MobileStoreOrderWork'] ?? {} });
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.stores.retry'] }));
    expect(
      await screen.findByText('3 products low in stock', {}, { timeout: 3000 }),
    ).toBeOnTheScreen();
  });

  it('is calm when nothing waits and nothing has sold, in Arabic', async () => {
    answerApi({
      MobileStores: BUSY_HOME['MobileStores'] ?? {},
      MobileStoreSales: { storeSales: [] },
      MobileStoreOrderWork: {
        storeOrders: { counts: { toConfirm: 0, unpaid: 0, unfulfilled: 0 }, items: [] },
        storeReturns: { counts: { requested: 0 } },
      },
      MobileStoreLowStock: { storeLowStock: { count: 0, locationName: null } },
    });
    await openApp('/home', 'ar');
    expect(
      await screen.findByText(ar['mobile.home.attention.empty'], {}, { timeout: 3000 }),
    ).toBeOnTheScreen();
    expect(screen.getByText(ar['mobile.home.recent.empty'])).toBeOnTheScreen();
    expect(screen.getAllByText(formatMinorAmount('ar', 0, 'JOD')).length).toBeGreaterThan(0);
  });

  it('opens the switcher from the store’s name', async () => {
    await openApp('/home');
    await fireEvent.press(await screen.findByRole('button', { name: /Urban Threads$/u }));
    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
  });
});

describe('More', () => {
  it('shows the person and their stores, opens the admin on the web, and the switcher', async () => {
    const view = await openApp('/more');
    expect(await screen.findByText('Rana Odeh', {}, { timeout: 3000 })).toBeOnTheScreen();
    expect(screen.getByText('rana@example.test')).toBeOnTheScreen();
    expect(screen.getByText(/Urban Threads.? · 2 stores/u)).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByRole('button', { name: new RegExp(en['mobile.more.openAdmin'], 'u') }),
    );
    expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:4320/');
    await fireEvent.press(
      screen.getByRole('button', { name: new RegExp(en['mobile.more.allStores'], 'u') }),
    );
    expect(
      await screen.findByRole('header', { name: en['mobile.stores.title'] }),
    ).toBeOnTheScreen();
    expect(view).toHavePathname('/stores');
  });

  it('offers a retry when the stores cannot be read', async () => {
    answerApi({ MobileStores: new TypeError('offline') });
    await openApp('/more');
    expect(
      await screen.findByText(en['mobile.stores.failed'], {}, { timeout: 4000 }),
    ).toBeOnTheScreen();
    answerApi(BUSY_HOME);
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.stores.retry'] }));
    expect(await screen.findByText('Rana Odeh', {}, { timeout: 3000 })).toBeOnTheScreen();
  });
});
