// A fake of the shopper's account routes (P4-08c) for the storefront's tests: one shopper
// signed in with the code `123456` (session `s…`), one order #1001 with two shipped shirts,
// and addresses kept in memory.

/** The fake session's token. */
export const SESSION = 's'.repeat(43);

/** The fake shopper's order line. */
export const LINE_ID = '0198c0de-0000-7000-8000-000000000001';

/** The fake shopper, as the account route answers them. */
export interface FakeCustomer {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  locale: string | null;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
  marketingConsent: boolean;
  createdAt: string;
  addresses: {
    id: string;
    label: string | null;
    isDefault: boolean;
    address: Record<string, unknown>;
  }[];
}

/** The fake shopper, changed by the tests' forms. */
export const fakeCustomer: { value: FakeCustomer } = {
  value: buildFakeCustomer(),
};

/** What the fake was asked to return. */
export const fakeReturns: unknown[] = [];

/**
 * Builds the fake shopper as they start: Rana, by email, no address.
 *
 * @returns The shopper.
 */
export function buildFakeCustomer(): FakeCustomer {
  return {
    id: '0198c0de-0000-7000-8000-0000000000c1',
    firstName: 'Rana',
    lastName: 'Saleh',
    phone: '+962790000001',
    email: 'rana@example.com',
    locale: null,
    ordersCount: 1,
    totalSpent: 52_000,
    lastOrderAt: '2026-12-20T10:00:00.000Z',
    marketingConsent: false,
    createdAt: '2026-03-01T10:00:00.000Z',
    addresses: [],
  };
}

/**
 * Builds the fake order #1001: two shirts shipped, none returned unless asked.
 *
 * @returns The order.
 */
function buildFakeAccountOrder() {
  const returned = fakeReturns.length > 0 ? 1 : 0;
  return {
    number: 1001,
    createdAt: '2026-12-20T10:00:00.000Z',
    status: 'confirmed',
    paymentMethod: 'cod',
    paymentStatus: 'paid',
    fulfillmentStatus: 'fulfilled',
    currency: 'JOD',
    totals: {
      subtotal: 49_000,
      shipping: 3_000,
      codFee: 0,
      tax: 0,
      taxIncluded: true,
      total: 52_000,
    },
    refunded: 0,
    shippingAddress: {
      firstName: 'Rana',
      lastName: 'Saleh',
      company: null,
      address1: 'Rainbow St 12',
      address2: null,
      city: 'Amman',
      region: 'JO-AM',
      postalCode: null,
      country: 'JO',
      phone: '+962790000001',
    },
    shippingRate: { rateId: 'rate-standard', name: 'Standard', minDays: 2, maxDays: 3 },
    lines: [
      {
        id: LINE_ID,
        productTitle: 'Linen Shirt',
        variantTitle: 'L',
        quantity: 2,
        unitPrice: 24_500,
        lineTotal: 49_000,
        returnableQuantity: 2 - returned,
      },
    ],
    shipments: [
      {
        carrier: 'Aramex',
        trackingNumber: '9981',
        status: 'delivered',
        createdAt: '2026-12-21T10:00:00.000Z',
        deliveredAt: '2026-12-22T10:00:00.000Z',
      },
    ],
    returns:
      returned > 0
        ? [
            {
              number: 1001,
              status: 'requested',
              reason: 'Wrong size',
              createdAt: '2026-12-23T10:00:00.000Z',
              lines: [{ orderLineId: LINE_ID, quantity: 1 }],
            },
          ]
        : [],
    canRequestReturn: returned < 2,
  };
}

/**
 * Answers a refusal.
 *
 * @param status - Its status.
 * @param code - Its code.
 * @param field - The field it names.
 * @returns The response.
 */
function answerRefusal(status: number, code: string, field?: string): Response {
  return Response.json({ error: { code, ...(field ? { field } : {}) } }, { status });
}

/**
 * Answers an account route.
 *
 * @param url - The request's URL.
 * @param init - The request.
 * @param body - Its JSON body.
 * @returns The response.
 */
export function answerFakeAccount(
  url: URL,
  init: RequestInit | undefined,
  body: Record<string, unknown>,
): Response {
  const method = init?.method ?? 'GET';
  const [kind, handle, extra] = url.pathname.split('/').slice(6);
  if (kind === 'code') {
    return body['contact'] === 'too-soon@example.com'
      ? answerRefusal(429, 'too_soon')
      : Response.json({
          channel: 'email',
          recipientMask: 'r•••@example.com',
          resendAt: '2026-12-24T10:01:00.000Z',
        });
  }
  if (kind === 'session' && method === 'POST') {
    return body['code'] === '123456'
      ? Response.json(
          { token: SESSION, expiresAt: '2027-01-23T10:00:00.000Z', persistent: body['remember'] },
          { status: 201 },
        )
      : answerRefusal(422, 'code_invalid');
  }
  if (new Headers(init?.headers).get('x-customer-token') !== SESSION) {
    return answerRefusal(401, 'signed_out');
  }
  const customer = fakeCustomer.value;
  if (kind === 'session') return new Response(null, { status: 204 });
  if (kind === undefined) {
    if (method === 'PUT') {
      if (body['firstName'] === '') return answerRefusal(400, 'validation', 'firstName');
      customer.firstName = String(body['firstName']);
      customer.marketingConsent = body['marketingConsent'] === true;
    }
    return Response.json(customer);
  }
  if (kind === 'addresses') {
    if (method === 'DELETE') {
      customer.addresses = customer.addresses.filter((entry) => entry.id !== handle);
      return Response.json(customer);
    }
    const address = body['address'] as Record<string, unknown>;
    if (address['address1'] === '') return answerRefusal(400, 'validation', 'address1');
    const id = handle ?? `0198c0de-0000-7000-8000-0000000000a${String(customer.addresses.length)}`;
    customer.addresses = [
      ...customer.addresses.filter((entry) => entry.id !== id),
      {
        id,
        label: (body['label'] as string | null) ?? null,
        isDefault: body['isDefault'] === true,
        address,
      },
    ];
    return Response.json(customer);
  }
  if (kind === 'orders' && handle === undefined) {
    const order = buildFakeAccountOrder();
    return Response.json({
      items: [
        {
          number: order.number,
          createdAt: order.createdAt,
          status: order.status,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: order.fulfillmentStatus,
          currency: order.currency,
          total: order.totals.total,
          itemCount: 2,
        },
      ],
      page: 1,
      pageCount: 1,
    });
  }
  if (kind === 'orders' && handle === '1001') {
    if (extra === 'returns') {
      const lines = body['lines'] as unknown[];
      if (lines.length === 0) return answerRefusal(400, 'validation', 'lines');
      fakeReturns.push(body);
      return Response.json(buildFakeAccountOrder(), { status: 201 });
    }
    return Response.json(buildFakeAccountOrder());
  }
  return answerRefusal(404, 'not_found');
}
