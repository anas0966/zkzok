// The store's customers in memory for the admin's jsdom tests (P4-08b): the list searched and
// sorted, a customer with addresses and notes, and their changes, refused as the API refuses
// them (a phone another customer has).
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';
import { readFakeText } from './fake-orders.ts';

/** An address as the API answers it. */
type FakeAddress = Record<string, string | null>;

/** A customer as the API answers them. */
export interface FakeCustomer {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  locale: string | null;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
  marketingConsent: boolean;
  createdAt: string;
  /** The member's role masks the contact (P4-11). */
  contactHidden: boolean;
  addresses: { id: string; label: string | null; isDefault: boolean; address: FakeAddress }[];
  notes: { id: string; body: string; authorName: string | null; createdAt: string }[];
}

/** The fake store's customers, and the inputs the API received. */
export const fakeCustomers = {
  customers: [] as FakeCustomer[],
  inputs: [] as Record<string, unknown>[],
};

/**
 * Builds a customer, changed per test.
 *
 * @param index - Their number, for their id and phone.
 * @param change - What the test changes.
 * @returns The customer.
 */
export function buildFakeCustomer(index: number, change: Partial<FakeCustomer> = {}): FakeCustomer {
  return {
    id: `customer-${String(index)}`,
    firstName: 'Ahmad',
    lastName: 'Saleh',
    phone: `+96279000000${String(index)}`,
    email: 'ahmad@example.com',
    locale: 'ar',
    ordersCount: 2,
    totalSpent: 98_000,
    lastOrderAt: '2026-12-23T10:24:00.000Z',
    marketingConsent: true,
    createdAt: '2026-03-01T10:00:00.000Z',
    contactHidden: false,
    addresses: [
      {
        id: `address-${String(index)}`,
        label: 'Home',
        isDefault: true,
        address: {
          firstName: 'Ahmad',
          lastName: 'Saleh',
          company: null,
          address1: 'Rainbow St 12',
          address2: null,
          city: 'Amman',
          region: 'JO-AM',
          postalCode: null,
          country: 'JO',
          phone: null,
        },
      },
    ],
    notes: [],
    ...change,
  };
}

/**
 * Puts the store back to no customers.
 */
export function resetFakeCustomers(): void {
  fakeCustomers.customers = [];
  fakeCustomers.inputs = [];
}

/**
 * Answers a customer's change, refusing a phone another customer has.
 *
 * @param field - The mutation's name.
 * @param customer - The customer, or `undefined`.
 * @param change - The change.
 * @returns The response.
 */
function answerFakeCustomerChange(
  field: string,
  customer: FakeCustomer | undefined,
  change: (customer: FakeCustomer) => void,
): Response {
  if (!customer) return buildGraphqlRefusal('NOT_FOUND', '');
  change(customer);
  return buildGraphqlReply({ [field]: customer });
}

/**
 * Answers the customers' operations against the fake customers.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerCustomersGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const customer = fakeCustomers.customers.find((each) => each.id === variables['customerId']);
  const input = (variables['input'] ?? {}) as Record<string, unknown>;
  const phoneTaken = (phone: unknown) =>
    fakeCustomers.customers.some((each) => each.phone === phone && each.id !== customer?.id);
  if (query.includes('query StoreCustomers')) {
    const search = readFakeText(variables['search']).toLowerCase();
    const items = fakeCustomers.customers
      .filter((each) =>
        `${each.firstName} ${each.lastName} ${each.phone} ${each.email ?? ''}`
          .toLowerCase()
          .includes(search),
      )
      .sort((a, b) => (variables['sort'] === 'spent' ? b.totalSpent - a.totalSpent : 0))
      .map((each) => {
        const home = each.addresses.find((address) => address.isDefault)?.address;
        return {
          ...each,
          city: home?.['city'] ?? null,
          country: home?.['country'] ?? null,
        };
      });
    return buildGraphqlReply({
      storeCustomers: {
        items,
        total: items.length,
        storeTotal: fakeCustomers.customers.length,
        page: 1,
        pageSize: 25,
        pageCount: Math.ceil(items.length / 25),
      },
    });
  }
  if (query.includes('query StoreCustomer(')) {
    return customer
      ? buildGraphqlReply({ storeCustomer: customer })
      : buildGraphqlRefusal('NOT_FOUND', '');
  }
  if (query.includes('mutation CreateCustomer')) {
    fakeCustomers.inputs.push(input);
    if (phoneTaken(input['phone'])) return buildGraphqlRefusal('VALIDATION', 'phone');
    const created = buildFakeCustomer(fakeCustomers.customers.length + 1, {
      firstName: readFakeText(input['firstName']),
      lastName: readFakeText(input['lastName']),
      phone: readFakeText(input['phone']),
      email: readFakeText(input['email']) || null,
      ordersCount: 0,
      totalSpent: 0,
      lastOrderAt: null,
      addresses: [],
    });
    fakeCustomers.customers.push(created);
    return buildGraphqlReply({ createCustomer: created });
  }
  if (query.includes('mutation UpdateCustomer')) {
    fakeCustomers.inputs.push(input);
    if (phoneTaken(input['phone'])) return buildGraphqlRefusal('VALIDATION', 'phone');
    return answerFakeCustomerChange('updateCustomer', customer, (each) => {
      Object.assign(each, {
        firstName: readFakeText(input['firstName']),
        lastName: readFakeText(input['lastName']),
        // Left out (a role that hides the contact), the phone and email stay.
        phone: 'phone' in input ? readFakeText(input['phone']) : each.phone,
        email: 'email' in input ? readFakeText(input['email']) || null : each.email,
        marketingConsent: input['marketingConsent'] === true,
      });
    });
  }
  if (query.includes('mutation SaveCustomerAddress')) {
    fakeCustomers.inputs.push(input);
    return answerFakeCustomerChange('saveCustomerAddress', customer, (each) => {
      const isDefault = input['isDefault'] === true || each.addresses.length === 0;
      if (isDefault) for (const address of each.addresses) address.isDefault = false;
      const saved = {
        id: readFakeText(variables['addressId']) || `address-new-${String(each.addresses.length)}`,
        label: readFakeText(input['label']) || null,
        isDefault,
        address: input['address'] as FakeAddress,
      };
      const index = each.addresses.findIndex((address) => address.id === saved.id);
      if (index === -1) each.addresses.push(saved);
      else each.addresses[index] = saved;
      // The default first, as the API answers.
      each.addresses.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    });
  }
  if (query.includes('mutation DeleteCustomerAddress')) {
    return answerFakeCustomerChange('deleteCustomerAddress', customer, (each) => {
      each.addresses = each.addresses.filter((address) => address.id !== variables['addressId']);
      const [first] = each.addresses;
      if (first && !each.addresses.some((address) => address.isDefault)) first.isDefault = true;
    });
  }
  if (query.includes('mutation AddCustomerNote')) {
    return answerFakeCustomerChange('addCustomerNote', customer, (each) => {
      each.notes.unshift({
        id: `note-${String(each.notes.length + 1)}`,
        body: readFakeText(variables['body']).trim(),
        authorName: 'Ahmad Odeh',
        createdAt: '2026-12-23T12:00:00.000Z',
      });
    });
  }
  return null;
}
