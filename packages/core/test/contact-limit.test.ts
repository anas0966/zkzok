// The "hide customer contact" limit in the admin (docs/tasks/P4-11-sales-permissions-audit.md):
// a role with it reads every order, return and customer with the phone and email masked, in
// lists, pages and action answers; it cannot change a customer's phone or email, though it
// edits the rest; the owner and a role without it read them whole; the worker's messages are
// untouched.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { beforeAll, describe, expect, it } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import {
  applyContactLimit,
  assignStoreRole,
  createRole,
  maskCustomerContact,
  type EffectiveAccess,
} from '../src/modules/permissions/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

const PHONE = '+962791112233';
const EMAIL = 'rana@example.com';
const MASKED = { phone: '+962•••••2233', email: 'r•••@example.com' };

let shop: OrderShop;
let orderId: string;
let customerId: string;

/** A member with a role on the shop: customers and orders edit, contact hidden. */
let limitedEditor: string;

/**
 * Adds a member to the shop with a new role of the owner's.
 *
 * @param input - The role.
 * @returns The member.
 */
async function addMemberWithNewRole(input: Parameters<typeof createRole>[3]): Promise<string> {
  const member = randomUUID();
  await runInTenantContext(client, { accountId: shop.accountId }, (tx) =>
    tx.insert(accountMembers).values({ accountId: shop.accountId, userId: member, role: 'member' }),
  );
  const role = await createRole(client, shop.owner, shop.accountId, input);
  await assignStoreRole(client, shop.owner, {
    storeId: shop.storeId,
    memberUserId: member,
    roleId: role.id,
  });
  return member;
}

/** Reads the order, its list row, the customer and their list row as a person. */
const READ_ALL = `query ($storeId: ID!, $orderId: ID!, $customerId: ID!) {
  storeOrders(storeId: $storeId) { items { id phone } }
  storeOrder(storeId: $storeId, orderId: $orderId) { email phone shippingAddress { phone } }
  storeCustomers(storeId: $storeId) { items { id phone email } }
  storeCustomer(storeId: $storeId, customerId: $customerId) {
    phone email contactHidden addresses { address { phone } }
  }
}`;

interface ReadAll {
  storeOrders: { items: { id: string; phone: string }[] };
  storeOrder: { email: string | null; phone: string; shippingAddress: { phone: string } };
  storeCustomers: { items: { id: string; phone: string | null; email: string | null }[] };
  storeCustomer: {
    phone: string | null;
    email: string | null;
    contactHidden: boolean;
    addresses: { address: { phone: string | null } }[];
  };
}

/**
 * Reads everything as a person, keeping the shop's order and customer.
 *
 * @param userId - The person.
 * @returns What they see.
 */
async function readAllAs(userId: string): Promise<ReadAll> {
  const seen = readData<ReadAll>(
    await runAs(userId, READ_ALL, { storeId: shop.storeId, orderId, customerId }),
  );
  return {
    ...seen,
    storeOrders: { items: seen.storeOrders.items.filter((row) => row.id === orderId) },
    storeCustomers: { items: seen.storeCustomers.items.filter((row) => row.id === customerId) },
  };
}

beforeAll(async () => {
  shop = await createOrderShop();
  const cartToken = await fillShopCart(shop, [[shop.card, 1]]);
  const placed = await createOrder(
    ORDER_DEPS,
    shop.storeId,
    cartToken,
    buildShopOrderInput(shop, { phone: PHONE, email: EMAIL, firstName: 'Rana' }),
  );
  orderId = placed.orderId;
  const order = readData<{ storeOrder: { customerId: string } }>(
    await runAs(
      shop.owner,
      `{ storeOrder(storeId: "${shop.storeId}", orderId: "${orderId}") { customerId } }`,
    ),
  );
  customerId = order.storeOrder.customerId;
  limitedEditor = await addMemberWithNewRole({
    name: 'Desk',
    permissions: {
      orders: { level: 'edit', export: false },
      customers: { level: 'edit', export: false },
    },
    limits: { hideCustomerContact: true, refundApprovalThresholdUsd: null },
  });
});

describe('the "hide customer contact" limit', () => {
  it('masks the phone and email for an accountant everywhere they read them', async () => {
    const accountant = await addMemberWithRole(
      shop.owner,
      shop.accountId,
      shop.storeId,
      'accountant',
    );
    const seen = await readAllAs(accountant);
    expect(seen.storeOrders.items).toEqual([{ id: orderId, phone: MASKED.phone }]);
    expect(seen.storeOrder).toEqual({ ...MASKED, shippingAddress: { phone: MASKED.phone } });
    expect(seen.storeCustomers.items).toEqual([{ id: customerId, ...MASKED }]);
    expect(seen.storeCustomer).toMatchObject({ ...MASKED, contactHidden: true });
    for (const entry of seen.storeCustomer.addresses) {
      expect(entry.address.phone).toBe(MASKED.phone);
    }
  });

  it('shows them whole to the owner and to a role without the limit', async () => {
    const support = await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'support');
    for (const person of [shop.owner, support]) {
      const seen = await readAllAs(person);
      expect(seen.storeOrder).toMatchObject({ phone: PHONE, email: EMAIL });
      expect(seen.storeCustomer).toMatchObject({
        phone: PHONE,
        email: EMAIL,
        contactHidden: false,
      });
    }
  });

  it('masks the answer of an action too, and keeps the contact through an edit', async () => {
    const noted = readData<{ addOrderNote: { phone: string } }>(
      await runAs(
        limitedEditor,
        `mutation { addOrderNote(storeId: "${shop.storeId}", orderId: "${orderId}", note: "Call first") { phone } }`,
      ),
    );
    expect(noted.addOrderNote.phone).toBe(MASKED.phone);
    // The name changes; the phone and email left out, or sent back masked, stay.
    const update = (input: string) =>
      runAs(
        limitedEditor,
        `mutation { updateCustomer(storeId: "${shop.storeId}", customerId: "${customerId}", input: ${input}) { firstName phone } }`,
      );
    expect(
      readData<{ updateCustomer: { firstName: string; phone: string } }>(
        await update('{ firstName: "Rana B." }'),
      ).updateCustomer,
    ).toEqual({ firstName: 'Rana B.', phone: MASKED.phone });
    expect(
      readData<{ updateCustomer: { firstName: string } }>(
        await update(`{ firstName: "Rana", phone: "${MASKED.phone}", email: "${MASKED.email}" }`),
      ).updateCustomer.firstName,
    ).toBe('Rana');
    const refused = await update('{ firstName: "Rana", phone: "+962790000000" }');
    expect(refused.errors?.[0]?.extensions).toMatchObject({ code: 'FORBIDDEN', field: 'phone' });
    // An address's phone sent back masked stays; a different one is refused.
    const { storeCustomer } = readData<{ storeCustomer: { addresses: { id: string }[] } }>(
      await runAs(
        shop.owner,
        `{ storeCustomer(storeId: "${shop.storeId}", customerId: "${customerId}") { addresses { id } } }`,
      ),
    );
    const addressId = storeCustomer.addresses[0]?.id ?? '';
    const saveAddress = (phone: string) =>
      runAs(
        limitedEditor,
        `mutation { saveCustomerAddress(storeId: "${shop.storeId}", customerId: "${customerId}", addressId: "${addressId}", input: { address: { firstName: "Rana", lastName: "Saleh", address1: "Rainbow St 14", city: "Amman", region: "JO-AM", country: "JO", phone: "${phone}" } }) { id } }`,
      );
    expect((await saveAddress(MASKED.phone)).errors).toBeUndefined();
    expect((await saveAddress('+962790000000')).errors?.[0]?.extensions).toMatchObject({
      code: 'FORBIDDEN',
      field: 'phone',
    });
    const whole = await readAllAs(shop.owner);
    expect(whole.storeCustomer).toMatchObject({ phone: PHONE, email: EMAIL });
    expect(whole.storeCustomer.addresses[0]?.address.phone).toBe(PHONE);
  });

  it('masks only when the limit applies, never for the owner', () => {
    const access = (isOwner: boolean, hideCustomerContact: boolean) =>
      ({ isOwner, limits: { hideCustomerContact } }) as unknown as EffectiveAccess;
    const contact = { phone: PHONE, email: EMAIL, name: 'Rana' };
    expect(applyContactLimit(access(false, true), contact)).toEqual({ ...MASKED, name: 'Rana' });
    expect(applyContactLimit(access(true, true), contact)).toBe(contact);
    expect(applyContactLimit(access(false, false), contact)).toBe(contact);
    expect(maskCustomerContact({ phone: null, email: null })).toEqual({ phone: null, email: null });
  });
});
