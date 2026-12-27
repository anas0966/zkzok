// A fake provider for the adapters' tests: a `fetch` that routes each call to a handler by
// method and path, and records every request (its headers and body) for the assertions.

/** A request as the fake received it. */
export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Headers;
  /** The raw body, `''` when none. */
  readonly body: string;
}

/** A handler's answer: a status and a JSON body, or `null` for no answer (network down). */
export type FakeAnswer = { readonly status: number; readonly json?: unknown } | null;

/** A route: `METHOD /path/:param`, with its handler. */
export type FakeRoutes = Record<
  string,
  (request: FakeRequest, params: Readonly<Record<string, string>>) => FakeAnswer
>;

/**
 * Builds the fake `fetch` over routes, and the list of requests it received.
 *
 * @param routes - `'POST /v1/refunds'` style keys; `:name` matches one path segment.
 * @returns The fetch and the requests.
 */
export function createProviderFake(routes: FakeRoutes): {
  readonly fetch: typeof fetch;
  readonly requests: FakeRequest[];
} {
  const requests: FakeRequest[] = [];
  const compiled = Object.entries(routes).map(([key, handle]) => {
    const [method = '', pattern = ''] = key.split(' ');
    const names: string[] = [];
    const source = pattern.replace(/:([a-z]+)/gu, (_match, name: string) => {
      names.push(name);
      return '([^/]+)';
    });
    return { method, regex: new RegExp(`^${source}$`, 'u'), names, handle };
  });
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const request: FakeRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : '',
    };
    requests.push(request);
    for (const route of compiled) {
      const match = route.regex.exec(url.pathname);
      if (route.method !== request.method || !match) continue;
      const params = Object.fromEntries(
        route.names.map((name, index) => [name, decodeURIComponent(match[index + 1] ?? '')]),
      );
      const answer = route.handle(request, params);
      if (!answer) throw new TypeError('fetch failed');
      return Promise.resolve(
        new Response(answer.json === undefined ? '' : JSON.stringify(answer.json), {
          status: answer.status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }
    return Promise.resolve(new Response('{"error":"no route"}', { status: 404 }));
  };
  return { fetch: fakeFetch, requests };
}

/** A shopper and order, as the checkout sends them. */
export const PAYMENT_REQUEST = {
  metadata: {
    storeId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    orderId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
    paymentId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d',
  },
  returnUrl: 'https://shop.zkzok.test/orders/tok/payment',
  entry: 'redirect' as const,
  idempotencyKey: 'order:1',
  orderNumber: 1001,
  customer: {
    firstName: 'Rania',
    lastName: 'Odeh',
    email: 'rania@example.test',
    phone: '+962791234567',
  },
};
