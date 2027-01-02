/**
 * The orders tab (P6-04): the list and its tabs, an order, and its actions by status and role.
 */
import './screen-mocks.ts';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { I18nManager } from 'react-native';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';
import { answerApi, apiRequests, GraphqlRefusal, type FakeAnswer } from './api-mock.ts';
import { openApp } from './app-router.tsx';
import { answerWith, fakeAuthClient } from './auth-client-mock.ts';

const en = MOBILE_CATALOGS.en;
const USER = { id: 'u1', name: 'Rana Odeh', email: 'rana@example.test' };
const NOW = Date.now();

/**
 * Builds the store with the person's level on orders.
 *
 * @param orders - Their level, or none.
 * @returns The store.
 */
function storeWithOrders(orders: 'edit' | 'view' | null): Record<string, unknown> {
  return {
    id: 's1',
    name: 'Urban Threads',
    storefrontUrl: 'https://urbanthreads.com',
    country: 'JO',
    archivedAt: null,
    trialEndsAt: null,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: orders ? [{ area: 'orders', level: orders, export: false }] : [],
  };
}

/**
 * Builds an order in the list.
 *
 * @param number - Its number.
 * @param fields - What differs.
 * @returns The order.
 */
function listed(number: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `o${String(number)}`,
    number,
    customerName: 'Ahmad Saleh',
    total: 128_000,
    currency: 'JOD',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    status: 'confirmed',
    fulfillmentStatus: 'unfulfilled',
    createdAt: new Date(NOW).toISOString(),
    itemCount: 2,
    ...fields,
  };
}

/**
 * Builds a page of the list.
 *
 * @param items - Its orders.
 * @param page - Which page of how many.
 * @param page.page - This page.
 * @param page.pageCount - How many.
 * @returns The answer.
 */
function pageOf(
  items: readonly Record<string, unknown>[],
  { page = 1, pageCount = 1 } = {},
): Record<string, unknown> {
  return {
    storeOrders: {
      counts: { all: 12, toConfirm: 1, unpaid: 3, unfulfilled: 8, cancelled: 0 },
      items,
      page,
      pageCount,
    },
  };
}

/**
 * Builds an order in full.
 *
 * @param fields - What differs from a confirmed cash order not shipped.
 * @returns The answer.
 */
function orderWith(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    storeOrder: {
      id: 'o1042',
      number: 1042,
      createdAt: new Date(NOW).toISOString(),
      currency: 'JOD',
      status: 'confirmed',
      paymentStatus: 'pending',
      paymentMethod: 'cod',
      fulfillmentStatus: 'unfulfilled',
      phone: '+962790000000',
      email: 'ahmad@example.test',
      note: 'Ring twice',
      refunded: 0,
      lines: [
        {
          id: 'l1',
          productTitle: 'Linen Shirt',
          variantTitle: 'White / M',
          quantity: 2,
          fulfilledQuantity: 0,
          unitPrice: 49_000,
          lineTotal: 98_000,
        },
        {
          id: 'l2',
          productTitle: 'Cotton Tee',
          variantTitle: null,
          quantity: 1,
          fulfilledQuantity: 1,
          unitPrice: 19_000,
          lineTotal: 19_000,
        },
      ],
      totals: {
        subtotal: 117_000,
        shipping: 7000,
        codFee: 1000,
        tax: 4000,
        taxIncluded: false,
        total: 129_000,
      },
      shippingRate: { name: 'Express' },
      shippingAddress: {
        firstName: 'Ahmad',
        lastName: 'Saleh',
        address1: 'Rainbow St 12',
        address2: 'Floor 2',
        city: 'Amman',
        region: null,
        country: 'JO',
      },
      ...fields,
    },
  };
}

/** The API for an owner-like person with one store. */
const ORDERS_API: Record<string, FakeAnswer> = {
  MobileStores: { myStores: [storeWithOrders('edit')] },
  MobileStoreOrderWork: {
    storeOrders: { counts: { toConfirm: 1, unpaid: 3, unfulfilled: 8 }, items: [] },
    storeReturns: { counts: { requested: 0 } },
  },
  MobileStoreSales: { storeSales: [] },
  MobileStoreOrders: pageOf([
    listed(1042, { paymentStatus: 'paid' }),
    listed(1041, { status: 'unconfirmed', itemCount: 1 }),
    listed(1039, {
      status: 'cancelled',
      createdAt: new Date(NOW - 86_400_000).toISOString(),
    }),
  ]),
  MobileStoreOrder: orderWith(),
  MobileFulfillmentLocations: {
    orderFulfillmentLocations: [
      { locationId: 'dubai', name: 'Dubai 3PL', lines: [{ orderLineId: 'l1', onHand: 1 }] },
      { locationId: 'amman', name: 'Amman Central', lines: [{ orderLineId: 'l1', onHand: 9 }] },
    ],
  },
  MobileConfirmOrder: { confirmOrderManually: { id: 'o1042' } },
  MobileMarkOrderPaid: { markOrderPaid: { id: 'o1042' } },
  MobileCancelOrder: { cancelOrder: { id: 'o1042' } },
  MobileFulfillOrder: { createOrderFulfillment: { id: 'o1042' } },
};

/**
 * The variables the last request of an operation was sent with.
 *
 * @param name - The operation.
 * @returns Its variables.
 */
function lastSent(name: string): Record<string, unknown> | undefined {
  return apiRequests.filter((request) => request.name === name).at(-1)?.variables;
}

/**
 * Finds the sheet's button for an action: the last of those named so (the screen's own comes
 * first).
 *
 * @param name - The action's label.
 * @returns The button.
 */
function findSheetButton(name: string): ReturnType<typeof screen.getByRole> {
  const last = screen.getAllByRole('button', { name }).at(-1);
  if (!last) throw new Error(`No button named ${name}.`);
  return last;
}

beforeEach(async () => {
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => undefined);
  fakeAuthClient.getSession.mockResolvedValue(answerWith({ user: USER, session: {} }));
  await SecureStore.setItemAsync('zkzok.storeId', 's1');
  answerApi(ORDERS_API);
});

describe('the orders list', () => {
  it('shows the tabs with their counts and the orders by day, and opens one', async () => {
    const view = await openApp('/orders');
    expect(
      await screen.findByText(/#.?1042.? · .?Ahmad Saleh/u, {}, { timeout: 3000 }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: /Unfulfilled.*8/u })).toBeOnTheScreen();
    expect(screen.getByText(en['mobile.orders.today'])).toBeOnTheScreen();
    expect(screen.getByText(en['mobile.orders.yesterday'])).toBeOnTheScreen();
    expect(screen.getAllByText(/Cash on delivery · 2 items/u)).toHaveLength(2);
    expect(screen.getByText(en['mobile.orders.badge.toConfirm'])).toBeOnTheScreen();
    // The badge, beside the tab of the same name.
    expect(screen.getAllByText(en['mobile.orders.badge.cancelled'])).toHaveLength(2);
    expect(screen.getAllByText(formatMinorAmount('en', 128_000, 'JOD')).length).toBe(3);

    await fireEvent.press(screen.getByText(/#.?1042.? · /u));
    expect(await screen.findByRole('header', { name: /Order #.?1042/u })).toBeOnTheScreen();
    expect(view).toHavePathname('/orders/o1042');
  });

  it('asks for a tab and a search, and reads the next page', async () => {
    answerApi({
      ...ORDERS_API,
      MobileStoreOrders: pageOf([listed(1042)], { page: 1, pageCount: 2 }),
    });
    await openApp('/orders?tab=unpaid');
    await screen.findByText(/#.?1042/u, {}, { timeout: 3000 });
    expect(lastSent('MobileStoreOrders')).toMatchObject({ input: { tab: 'unpaid', page: 1 } });

    await fireEvent.press(screen.getByRole('button', { name: /Show more/u }));
    expect(lastSent('MobileStoreOrders')).toMatchObject({ input: { page: 2 } });

    await fireEvent.press(screen.getByRole('tab', { name: /^All/u }));
    await fireEvent.changeText(screen.getByLabelText(en['mobile.orders.search']), ' Rana ');
    await fireEvent(screen.getByLabelText(en['mobile.orders.search']), 'submitEditing');
    expect(lastSent('MobileStoreOrders')).toMatchObject({ input: { tab: 'all', search: 'Rana' } });
  });

  it('says when nothing matches, and retries a failed read', async () => {
    answerApi({ ...ORDERS_API, MobileStoreOrders: new TypeError('offline') });
    await openApp('/orders');
    expect(
      await screen.findByText(en['mobile.orders.failed'], {}, { timeout: 4000 }),
    ).toBeOnTheScreen();
    answerApi({ ...ORDERS_API, MobileStoreOrders: pageOf([]) });
    await fireEvent.press(screen.getByRole('button', { name: en['common.retry'] }));
    expect(await screen.findByText(en['mobile.orders.empty'])).toBeOnTheScreen();
  });
});

describe('an order', () => {
  it('shows what was sold, the amounts, the customer, and the note', async () => {
    await openApp('/orders/o1042');
    expect(await screen.findByText('Linen Shirt', {}, { timeout: 3000 })).toBeOnTheScreen();
    expect(screen.getByText(/1 shipped/u)).toBeOnTheScreen();
    expect(screen.getByText(/Shipping · .?Express/u)).toBeOnTheScreen();
    expect(screen.getByText(formatMinorAmount('en', 129_000, 'JOD'))).toBeOnTheScreen();
    expect(screen.getByText(en['mobile.order.codFee'])).toBeOnTheScreen();
    expect(screen.getByText('Ring twice')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('link', { name: en['mobile.order.call'] }));
    await fireEvent.press(screen.getByRole('link', { name: en['mobile.order.whatsapp'] }));
    expect(Linking.openURL).toHaveBeenCalledWith('tel:+962790000000');
    expect(Linking.openURL).toHaveBeenCalledWith('https://wa.me/962790000000');
  });

  it('hides calling a number the role masks, and offers no action to a viewer', async () => {
    answerApi({
      ...ORDERS_API,
      MobileStores: { myStores: [storeWithOrders('view')] },
      MobileStoreOrder: orderWith({ phone: '+962•••••0000' }),
    });
    await openApp('/orders/o1042');
    expect(
      await screen.findByText(en['mobile.order.contactHidden'], {}, { timeout: 3000 }),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('link', { name: en['mobile.order.call'] })).toBeNull();
    expect(screen.queryByRole('button', { name: en['mobile.order.action.fulfill'] })).toBeNull();
  });

  it('confirms a cash-on-delivery order after asking', async () => {
    answerApi({ ...ORDERS_API, MobileStoreOrder: orderWith({ status: 'unconfirmed' }) });
    await openApp('/orders/o1042');
    await fireEvent.press(
      await screen.findByRole(
        'button',
        { name: en['mobile.order.action.confirm'] },
        { timeout: 3000 },
      ),
    );
    expect(screen.getByText(en['mobile.order.confirmMessage'])).toBeOnTheScreen();
    await fireEvent.press(findSheetButton(en['mobile.order.action.confirm']));
    expect(lastSent('MobileConfirmOrder')).toEqual({ storeId: 's1', orderId: 'o1042' });
  });

  it('marks a transfer paid, and words a refusal when the order changed meanwhile', async () => {
    answerApi({
      ...ORDERS_API,
      MobileStoreOrder: orderWith({ status: 'awaiting_payment', paymentMethod: 'bank_transfer' }),
      MobileMarkOrderPaid: new GraphqlRefusal('INVALID_STATE'),
    });
    await openApp('/orders/o1042');
    await fireEvent.press(
      await screen.findByRole(
        'button',
        { name: en['mobile.order.action.markPaid'] },
        { timeout: 3000 },
      ),
    );
    await fireEvent.press(findSheetButton(en['mobile.order.action.markPaid']));
    expect(await screen.findByText(en['mobile.order.failure.state'])).toBeOnTheScreen();
  });

  it('cancels only with a reason', async () => {
    await openApp('/orders/o1042');
    await fireEvent.press(
      await screen.findByRole(
        'button',
        { name: en['mobile.order.action.cancel'] },
        { timeout: 3000 },
      ),
    );
    const confirm = findSheetButton(en['mobile.order.action.cancel']);
    expect(confirm).toBeDisabled();
    await fireEvent.changeText(
      screen.getByLabelText(en['mobile.order.cancelReason']),
      ' Out of stock ',
    );
    await fireEvent.press(confirm);
    expect(lastSent('MobileCancelOrder')).toEqual({
      storeId: 's1',
      orderId: 'o1042',
      reason: 'Out of stock',
    });
  });

  it('fulfils what is left from the location holding it, with a tracking number', async () => {
    await openApp('/orders/o1042');
    await fireEvent.press(
      await screen.findByRole(
        'button',
        { name: en['mobile.order.action.fulfill'] },
        { timeout: 3000 },
      ),
    );
    // Dubai holds 1 of the 2 shirts left; Amman holds them all.
    expect(
      await screen.findByRole('radio', { name: 'Amman Central', checked: true }),
    ).toBeOnTheScreen();
    await fireEvent.changeText(
      screen.getByLabelText(en['mobile.order.fulfill.tracking']),
      'ARX-123',
    );
    await fireEvent.press(screen.getByRole('button', { name: en['mobile.order.fulfill.submit'] }));
    expect(lastSent('MobileFulfillOrder')).toEqual({
      storeId: 's1',
      orderId: 'o1042',
      input: {
        locationId: 'amman',
        lines: [{ orderLineId: 'l1', quantity: 2 }],
        notifyCustomer: true,
        trackingNumber: 'ARX-123',
      },
    });
  });
});

describe('the orders tab', () => {
  it('opens from the home’s attention row on its tab', async () => {
    const view = await openApp('/home');
    await fireEvent.press(await screen.findByText('8 orders to fulfill', {}, { timeout: 3000 }));
    expect(await screen.findByText(/#.?1042/u, {}, { timeout: 3000 })).toBeOnTheScreen();
    expect(view).toHavePathname('/orders');
    expect(lastSent('MobileStoreOrders')).toMatchObject({ input: { tab: 'unfulfilled' } });
  });
});
