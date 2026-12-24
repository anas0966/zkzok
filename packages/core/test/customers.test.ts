// Customers against the real test database (docs/tasks/P4-08-customers.md, P4-08a): an order
// joins its phone's customer or a new one (two at once make one), keeps its address once, and
// moves the customer's totals as it is placed, cancelled or refunded; the admin lists, searches
// and sorts customers, reads one, adds and changes them, their addresses and notes; a viewer
// changes nothing, and another store's customer stays out of reach.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CustomerError,
  addCustomerNote,
  createStoreCustomer,
  deleteCustomerAddress,
  findStoreCustomer,
  listStoreCustomers,
  parseCustomerAddress,
  parseCustomerDetails,
  saveCustomerAddress,
  updateStoreCustomer,
} from '../src/modules/customers/index.ts';
import { connectInventoryToCatalog } from '../src/modules/inventory/index.ts';
import {
  cancelOrder,
  createOrder,
  listStoreOrders,
  type PlaceOrderInput,
} from '../src/modules/orders/index.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  readShopOwner,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

let shop: OrderShop;
let other: OrderShop;
let owner: { userId: string; name: string };

/**
 * Places an order of one card in a shop.
 *
 * @param target - The shop.
 * @param change - What the order changes.
 * @returns The order's id.
 */
async function placeCardOrder(
  target: OrderShop,
  change: Partial<PlaceOrderInput> = {},
): Promise<string> {
  const token = await fillShopCart(target, [[target.card, 1]]);
  const placed = await createOrder(
    ORDER_DEPS,
    target.storeId,
    token,
    buildShopOrderInput(target, change),
  );
  return placed.orderId;
}

/**
 * Reads the refusal of a customers call.
 *
 * @param work - The call.
 * @returns Its code and field.
 */
async function catchCustomerError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CustomerError) return [error.code, error.field];
    throw error;
  }
  throw new Error('The call was not refused.');
}

/**
 * Finds a shop's customer by phone through the list.
 *
 * @param target - The shop.
 * @param phone - The phone.
 * @returns The customer's row.
 */
async function findCustomerRow(target: OrderShop, phone: string) {
  const page = await listStoreCustomers(client, target.owner, target.storeId, {
    search: phone,
  });
  return page.items.find((item) => item.phone === phone);
}

/**
 * A phone no test used yet.
 *
 * @returns The phone.
 */
function buildFreshPhone(): string {
  return `+96278${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
}

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createOrderShop();
  other = await createOrderShop();
  owner = readShopOwner(shop);
});

describe('rules', () => {
  it('checks an address and a customer’s details', () => {
    const address = parseCustomerAddress({
      firstName: ' Rana ',
      lastName: 'Odeh',
      address1: 'Rainbow St 12',
      city: 'Amman',
      region: 'jo-am',
      country: 'jo',
      phone: '+٩٦٢٧٩٠٠٠٠٠٠٠',
    });
    expect(address).toMatchObject({ firstName: 'Rana', region: 'JO-AM', country: 'JO' });
    expect(() => parseCustomerAddress({ ...address, region: null, phone: null })).toThrow(
      CustomerError,
    );
    expect(() => parseCustomerDetails({ firstName: 'Rana', phone: 'abc' })).toThrow(CustomerError);
    expect(
      parseCustomerDetails({ firstName: 'Rana', phone: '+962790000001', email: 'RANA@X.COM' }),
    ).toMatchObject({ email: 'rana@x.com', lastName: '', marketingConsent: false });
  });
});

describe('orders and their customers', () => {
  it('joins orders of one phone to one customer, keeps each address once, and moves the totals', async () => {
    const phone = buildFreshPhone();
    const first = await placeCardOrder(shop, { phone, email: null, marketingConsent: true });
    await placeCardOrder(shop, { phone, email: 'rana@example.com', firstName: 'Rana' });
    await placeCardOrder(shop, { phone, email: null, address1: 'Abdali Blvd 9' });
    const row = await findCustomerRow(shop, phone);
    expect(row).toMatchObject({
      ordersCount: 3,
      email: 'rana@example.com',
      marketingConsent: true,
    });
    const customer = await findStoreCustomer(client, owner.userId, shop.storeId, row?.id ?? '');
    expect(customer.addresses.map((each) => [each.address.address1, each.isDefault])).toEqual([
      ['Rainbow St 12', true],
      ['Abdali Blvd 9', false],
    ]);
    const orders = await listStoreOrders(client, owner.userId, shop.storeId, {
      customerId: customer.id,
    });
    expect(orders.items).toHaveLength(3);
    const spent = customer.totalSpent;
    await cancelOrder(client, owner, shop.storeId, first, '');
    const after = await findStoreCustomer(client, owner.userId, shop.storeId, customer.id);
    expect(after.ordersCount).toBe(2);
    expect(after.totalSpent).toBe(spent - spent / 3);
  });

  it('makes one customer of two orders from a new phone at once', async () => {
    const phone = buildFreshPhone();
    await Promise.all([placeCardOrder(shop, { phone }), placeCardOrder(shop, { phone })]);
    const page = await listStoreCustomers(client, owner.userId, shop.storeId, { search: phone });
    expect(page.items.filter((item) => item.phone === phone)).toHaveLength(1);
    expect(page.items[0]?.ordersCount).toBe(2);
  });
});

describe('the admin’s customers', () => {
  it('adds, searches, sorts and changes customers, their addresses and notes', async () => {
    const phone = buildFreshPhone();
    const created = await createStoreCustomer(client, owner, shop.storeId, {
      firstName: 'Hani',
      lastName: 'Mansour',
      phone,
      email: 'hani@example.com',
      address: {
        firstName: 'Hani',
        lastName: 'Mansour',
        address1: 'Garden St 3',
        city: 'Irbid',
        region: 'JO-IR',
        country: 'JO',
      },
    });
    expect(created.addresses[0]).toMatchObject({ isDefault: true, address: { city: 'Irbid' } });
    expect(
      await catchCustomerError(
        createStoreCustomer(client, owner, shop.storeId, { firstName: 'Copy', phone }),
      ),
    ).toEqual(['VALIDATION', 'phone']);
    const found = await listStoreCustomers(client, owner.userId, shop.storeId, {
      search: 'mansour',
    });
    expect(found.items.map((item) => item.id)).toContain(created.id);
    expect(found.items.find((item) => item.id === created.id)?.city).toBe('Irbid');
    const bySpent = await listStoreCustomers(client, owner.userId, shop.storeId, { sort: 'spent' });
    const spent = bySpent.items.map((item) => item.totalSpent);
    expect(spent).toEqual([...spent].sort((a, b) => b - a));
    expect(bySpent.storeTotal).toBeGreaterThanOrEqual(bySpent.items.length);
    const renamed = await updateStoreCustomer(client, owner, shop.storeId, created.id, {
      firstName: 'Hani',
      lastName: 'Saleh',
      phone,
      marketingConsent: true,
    });
    expect(renamed).toMatchObject({ lastName: 'Saleh', marketingConsent: true, email: null });
    // A second address as the default, then the default deleted: the first is the default again.
    const first = created.addresses[0]?.address;
    if (!first) throw new Error('The customer has no address.');
    const added = await saveCustomerAddress(client, owner, shop.storeId, created.id, null, {
      label: 'Office',
      address: { ...first, address1: 'Office Tower 1' },
      isDefault: true,
    });
    expect(added.addresses.map((each) => [each.label, each.isDefault])).toEqual([
      ['Office', true],
      [null, false],
    ]);
    const removed = await deleteCustomerAddress(
      client,
      owner,
      shop.storeId,
      created.id,
      added.addresses[0]?.id ?? '',
    );
    expect(removed.addresses).toMatchObject([
      { isDefault: true, address: { address1: 'Garden St 3' } },
    ]);
    const noted = await addCustomerNote(client, owner, shop.storeId, created.id, ' Prefers calls ');
    expect(noted.notes[0]).toMatchObject({ body: 'Prefers calls', authorName: owner.name });
    expect(
      await catchCustomerError(addCustomerNote(client, owner, shop.storeId, created.id, ' ')),
    ).toEqual(['VALIDATION', 'body']);
  });

  it('lets a viewer read but not change, and keeps another store’s customer out', async () => {
    const created = await createStoreCustomer(client, owner, shop.storeId, {
      firstName: 'Dana',
      phone: buildFreshPhone(),
    });
    const viewer = await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'accountant');
    expect((await findStoreCustomer(client, viewer, shop.storeId, created.id)).firstName).toBe(
      'Dana',
    );
    expect(
      (
        await catchCustomerError(
          addCustomerNote(
            client,
            { userId: viewer, name: 'Viewer' },
            shop.storeId,
            created.id,
            'x',
          ),
        )
      )[0],
    ).toBe('FORBIDDEN');
    expect(
      (
        await catchCustomerError(findStoreCustomer(client, other.owner, other.storeId, created.id))
      )[0],
    ).toBe('NOT_FOUND');
  });
});
