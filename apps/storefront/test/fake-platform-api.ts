// A stand-in for the platform's internal storefront routes (P3-03), for the Worker's tests:
// stores with products, collections, content pages, redirects and passwords, answered like the real API (token, 404, pages).
import { answerFakeAccount } from './fake-account.ts';
import type {
  PublicThemeSettings,
  StorefrontMenus,
  StorefrontCollection,
  StorefrontContentPage,
  StorefrontProduct,
  StorefrontProductCard,
  StorefrontStore,
} from '@zkzok/core/online-store';
import { describeProductFacets, readProductFilters } from '@zkzok/core/online-store/filters';

export const TOKEN = 'test-only-storefront-token-of-32-characters';

/** The preview token the stand-in accepts (the platform signs real ones). */
export const PREVIEW_TOKEN = 'v1.preview.1.token';

/** The access token the stand-in gives for the right password (P3-06d). */
export const ACCESS_TOKEN = 'v1.access.1.token';

/** A store the fake API serves. */
export interface FakeStoreData {
  readonly store: StorefrontStore;
  readonly products: readonly StorefrontProduct[];
  readonly collections: readonly {
    readonly collection: StorefrontCollection;
    readonly handles: readonly string[];
  }[];
  /** Content pages (P3-06b); a hidden one shows with the preview token only. */
  readonly pages?: readonly { readonly page: StorefrontContentPage; readonly hidden?: boolean }[];
  /** Redirects by asked path (P3-06d). */
  readonly redirects?: Readonly<Record<string, string>>;
  /** The store's password, when it is protected (P3-06d). */
  readonly password?: string;
}

/**
 * Builds a store selling in Jordan (JOD) and Saudi Arabia (SAR), in Arabic and English.
 *
 * @param id - The store id.
 * @param name - Its name.
 * @param defaultLocale - Its default language.
 * @param theme - Its published theme settings (none by default).
 * @param menus - Its header and footer menus (none by default, P3-06c).
 * @returns The store.
 */
export function buildFakeStore(
  id: string,
  name: string,
  defaultLocale: 'ar' | 'en' = 'ar',
  theme: Partial<PublicThemeSettings> | null = null,
  menus: StorefrontMenus = { header: null, footer: [] },
): StorefrontStore {
  const markets = [
    { country: 'JO', currency: 'JOD' },
    { country: 'SA', currency: 'SAR' },
  ] as const;
  return {
    id,
    name,
    locale: defaultLocale,
    locales: ['ar', 'en'],
    defaultLocale,
    market: markets[0],
    markets,
    menus,
    locked: false,
    closed: false,
    preferences: {
      home: { title: null, description: null },
      shareImage: null,
      passwordMessage: null,
      trackers: [],
    },
    theme: {
      version: theme ? 1 : null,
      preview: false,
      settings: {
        accent: null,
        announcement: null,
        hero: { heading: null, subheading: null, button: null, image: null },
        values: [],
        story: null,
        featured: { heading: null, collection: null },
        footer: { about: null },
        ...theme,
      },
    },
  };
}

/**
 * Builds a product in JOD with one variant and one image.
 *
 * @param handle - Its handle.
 * @param title - Its title.
 * @param priceMinor - Its price in fils.
 * @param extra - Other fields to set.
 * @returns The product.
 */
export function buildFakeProduct(
  handle: string,
  title: string,
  priceMinor: number,
  extra: Partial<StorefrontProduct> = {},
): StorefrontProduct {
  const amount = { amountMinor: priceMinor, currency: 'JOD' } as const;
  return {
    id: `id-${handle}`,
    handle,
    title,
    descriptionHtml: '<p>وصف</p>',
    vendor: 'Atelier',
    productType: null,
    tags: [],
    seo: { title, description: null },
    options: [{ name: 'اللون', values: [{ value: 'أزرق', label: 'أزرق' }] }],
    variants: [
      {
        id: `v-${handle}`,
        optionValues: ['أزرق'],
        title: 'أزرق',
        sku: null,
        price: { amount, compareAt: null },
        available: true,
      },
    ],
    images: [
      {
        id: `m-${handle}`,
        alt: title,
        width: 800,
        height: 1000,
        src: `https://images.example/${handle}.webp`,
        srcset: {
          avif: `https://images.example/${handle}.avif 256w`,
          webp: `https://images.example/${handle}.webp 256w`,
        },
      },
    ],
    price: { min: amount, max: amount, compareAt: null },
    available: true,
    ...extra,
  };
}

/**
 * The card of a product, as lists show it.
 *
 * @param product - The product.
 * @returns Its card.
 */
function toCard(product: StorefrontProduct): StorefrontProductCard {
  return {
    id: product.id,
    handle: product.handle,
    title: product.title,
    vendor: product.vendor,
    image: product.images[0] ?? null,
    price: product.price,
    available: product.available,
  };
}

/**
 * Pages some products like the API: `page` and `pageSize` from the query.
 *
 * @param products - All matching products.
 * @param query - The request's query.
 * @returns The page.
 */
function buildPage(products: readonly StorefrontProduct[], query: URLSearchParams) {
  const page = Number(query.get('page') ?? '1');
  const pageSize = Number(query.get('pageSize') ?? '24');
  return {
    items: products.slice((page - 1) * pageSize, page * pageSize).map(toCard),
    total: products.length,
    page,
    pageSize,
    pageCount: Math.ceil(products.length / pageSize),
  };
}

/**
 * Creates the fake: a `fetch` for the Worker, and the URLs it was asked.
 *
 * @param stores - The stores by id.
 * @param broken - Store ids whose reads fail as if the API were down.
 * @returns The fake.
 */
export function createFakePlatformApi(
  stores: Readonly<Record<string, FakeStoreData>>,
  broken: ReadonlySet<string> = new Set(),
): { fetch: typeof fetch; requested: string[] } {
  const requested: string[] = [];
  const answer = (input: RequestInfo | URL, init?: RequestInit): Response | null => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    requested.push(`${url.pathname}${url.search}`);
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${TOKEN}`) {
      return new Response(null, { status: 401 });
    }
    const [, , , , storeId = '', kind, handle] = url.pathname.split('/').map(decodeURIComponent);
    if (broken.has(storeId)) return null;
    const storeData = stores[storeId];
    if (!storeData) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
    const query = url.searchParams;
    if (kind === undefined) {
      const market = storeData.store.markets.find((entry) => entry.country === query.get('market'));
      // The platform checks preview tokens; here one known token shows a draft (ADR-0022).
      const preview = query.get('preview') === PREVIEW_TOKEN;
      // A protected store stays locked without the access token or a preview (P3-06d).
      const locked =
        storeData.password !== undefined && !preview && query.get('access') !== ACCESS_TOKEN;
      return Response.json({
        ...storeData.store,
        locked,
        ...(market ? { market } : {}),
        ...(preview
          ? {
              theme: {
                ...storeData.store.theme,
                preview: true,
                settings: { ...storeData.store.theme.settings, announcement: 'إعلان المسودة' },
              },
            }
          : {}),
      });
    }
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, string>) : {};
    if (url.pathname.startsWith('/checkout/v1/')) {
      if (url.pathname.split('/')[5] === 'account') return answerFakeAccount(url, init, body);
      return url.pathname.split('/')[5] === 'cart'
        ? answerFakeCart(storeData, url, init, body)
        : answerFakeCheckout(storeData, url, init, body);
    }
    if (kind === 'redirects' && handle === 'resolve') {
      const location = storeData.redirects?.[body['path'] ?? ''];
      return location
        ? Response.json({ location })
        : Response.json({ error: { code: 'not_found' } }, { status: 404 });
    }
    if (kind === 'access') {
      if (body['password'] === 'too-many') {
        return Response.json({ error: { code: 'rate_limited' } }, { status: 429 });
      }
      return body['password'] === storeData.password
        ? Response.json({ token: ACCESS_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z' })
        : Response.json({ error: { code: 'wrong_password' } }, { status: 403 });
    }
    if (kind === 'sitemap') {
      // A store behind its password lists nothing (P3-09); products are 2,000 a file.
      if (storeData.password !== undefined) {
        return Response.json({ error: { code: 'not_found' } }, { status: 404 });
      }
      const page = Number(query.get('page') ?? '1');
      const listed = query.get('kind');
      const updatedAt = '2026-12-01T10:00:00.000Z';
      const entries =
        listed === 'products'
          ? storeData.products
              .slice((page - 1) * 2000, page * 2000)
              .map((product) => ({ path: `/products/${product.handle}`, updatedAt }))
          : listed === 'collections'
            ? storeData.collections.map((entry) => ({
                path: `/collections/${entry.collection.handle}`,
                updatedAt,
              }))
            : [
                { path: '/', updatedAt: null },
                ...(storeData.pages ?? [])
                  .filter((entry) => !entry.hidden)
                  .map((entry) => ({ path: `/pages/${entry.page.handle}`, updatedAt })),
              ];
      return Response.json({
        entries,
        productPages: Math.max(1, Math.ceil(storeData.products.length / 2000)),
      });
    }
    if (kind === 'pages') {
      const preview = query.get('preview') === PREVIEW_TOKEN;
      const found = (storeData.pages ?? []).find(
        (entry) => entry.page.handle === handle && (!entry.hidden || preview),
      );
      return found
        ? Response.json({ page: found.page, preview })
        : Response.json({ error: { code: 'not_found' } }, { status: 404 });
    }
    if (kind === 'products' && handle === undefined) {
      const q = query.get('q');
      return Response.json(
        buildPage(
          q
            ? storeData.products.filter((product) => product.title.includes(q))
            : storeData.products,
          query,
        ),
      );
    }
    if (kind === 'products') {
      const product = storeData.products.find((entry) => entry.handle === handle);
      return product ? Response.json(product) : Response.json({}, { status: 404 });
    }
    if (kind === 'collections' && handle === undefined) {
      return Response.json(storeData.collections.map((entry) => entry.collection));
    }
    const found = storeData.collections.find((entry) => entry.collection.handle === handle);
    if (!found) return Response.json({}, { status: 404 });
    const all = storeData.products.filter((product) => found.handles.includes(product.handle));
    // Types and option values filter, as the platform does (P3-05b); counts are simple.
    const shopper = readProductFilters(
      Object.fromEntries(
        [...new Set(query.keys())].map((key) => {
          const values = query.getAll(key);
          return [key, values.length > 1 ? values : values[0]];
        }),
      ),
    );
    const members = all.filter(
      (product) =>
        (shopper.productTypes.length === 0 ||
          shopper.productTypes.includes(product.productType ?? '')) &&
        shopper.options.every((option) =>
          product.options.some(
            (own) =>
              own.name === option.name &&
              own.values.some((entry) => option.values.includes(entry.value)),
          ),
        ),
    );
    const prices = all.flatMap((product) => (product.price ? [product.price.min.amountMinor] : []));
    const names = [...new Set(all.flatMap((product) => product.options.map((own) => own.name)))];
    const facets = describeProductFacets(
      {
        availability: {
          in: all.filter((product) => product.available).length,
          out: all.filter((product) => !product.available).length,
        },
        price:
          prices.length > 0
            ? { minMinor: Math.min(...prices), maxMinor: Math.max(...prices) }
            : null,
        productTypes: [...new Set(all.map((product) => product.productType ?? ''))]
          .filter(Boolean)
          .map((value) => ({
            value,
            count: all.filter((product) => product.productType === value).length,
          })),
        options: names.map((name) => ({
          name,
          values: [
            ...new Set(
              all.flatMap((product) =>
                product.options
                  .filter((own) => own.name === name)
                  .flatMap((own) => own.values.map((entry) => entry.value)),
              ),
            ),
          ].map((value) => ({
            value,
            count: all.filter((product) =>
              product.options.some(
                (own) => own.name === name && own.values.some((entry) => entry.value === value),
              ),
            ).length,
          })),
        })),
      },
      shopper,
      new Map(),
      'JOD',
    );
    return Response.json({
      collection: found.collection,
      products: buildPage(members, query),
      facets,
    });
  };
  return {
    requested,
    fetch: (input, init) => {
      const response = answer(input, init);
      return response
        ? Promise.resolve(response)
        : Promise.reject(new TypeError('connection refused'));
    },
  };
}

/** A fake cart: its lines (variant → quantity) and note. */
interface FakeCart {
  lines: Map<string, number>;
  note: string | null;
}

/**
 * Prices a fake cart as the API would: a variant sells up to 3 units, `v-sold-out` none; JOD,
 * or another store currency in the `SA` market (so its checkout is blocked).
 *
 * @param storeData - The store.
 * @param url - The request's URL (its market).
 * @param cart - The cart.
 * @returns The priced cart.
 */
function describeFakeCart(storeData: FakeStoreData, url: URL, cart: FakeCart | undefined) {
  const variants = storeData.products.flatMap((product) =>
    product.variants.map((variant) => ({ product, variant })),
  );
  {
    const lines = [...(cart?.lines ?? new Map<string, number>())].flatMap(
      ([variantId, quantity]) => {
        const found = variants.find((entry) => entry.variant.id === variantId);
        if (!found) return [];
        const unit = found.variant.price.amount;
        const sold = variantId === 'v-sold-out';
        return [
          {
            variantId,
            productId: found.product.id,
            productHandle: found.product.handle,
            productTitle: found.product.title,
            title: found.variant.title,
            image: null,
            price: found.variant.price,
            available: !sold,
            quantity,
            maxQuantity: sold ? 0 : 3,
            lineTotal: sold
              ? null
              : { amountMinor: unit.amountMinor * quantity, currency: unit.currency },
          },
        ];
      },
    );
    const counted = lines.filter((line) => line.lineTotal);
    const subtotal = counted.reduce((sum, line) => sum + (line.lineTotal?.amountMinor ?? 0), 0);
    return {
      lines,
      itemCount: counted.reduce((sum, line) => sum + line.quantity, 0),
      subtotal: { amountMinor: subtotal, currency: 'JOD' },
      storeCurrency: url.searchParams.get('market') === 'SA' ? 'SAR' : 'JOD',
      note: cart?.note ?? null,
      noteEnabled: true,
      freeShipping: { thresholdMinor: 50_000, remainingMinor: Math.max(0, 50_000 - subtotal) },
    };
  }
}

/** The contacts the checkout sent (P4-10), oldest first. */
export const fakeCheckoutContacts: Record<string, unknown>[] = [];

/** The reminder link token the fake knows (P4-10); any other opens nothing. */
export const FAKE_REMINDER_TOKEN = 'r'.repeat(43);

/** The fake's carts, by token: their lines (variant → quantity) and note. */
export const fakeCarts = new Map<string, FakeCart>();

/** The next token the fake hands out. */
let nextFakeCart = 0;

/**
 * Answers the checkout's cart routes (P4-04) against the store's products: a variant sells up
 * to 3 units, `v-sold-out` none; the cart is priced in JOD.
 *
 * @param storeData - The store.
 * @param url - The request's URL.
 * @param init - The request.
 * @param body - Its JSON body.
 * @returns The response.
 */
function answerFakeCart(
  storeData: FakeStoreData,
  url: URL,
  init: RequestInit | undefined,
  body: Record<string, unknown>,
): Response {
  const headers = new Headers(init?.headers);
  const token = headers.get('x-cart-token');
  const method = init?.method ?? 'GET';
  const segments = url.pathname.split('/').slice(6);
  const variants = storeData.products.flatMap((product) =>
    product.variants.map((variant) => ({ product, variant })),
  );
  const describe = (cart: FakeCart | undefined) => describeFakeCart(storeData, url, cart);
  const cart = token ? fakeCarts.get(token) : undefined;
  if (segments[0] === 'shipping-estimate') {
    const country = url.searchParams.get('country');
    return Response.json(
      country === 'JO'
        ? {
            shipsThere: true,
            rates: [
              {
                name: 'Standard',
                minDays: 2,
                maxDays: 3,
                price: { amountMinor: 3_000, currency: 'JOD' },
                codAllowed: true,
              },
              ...(url.searchParams.get('region') === 'JO-AM'
                ? [
                    {
                      name: 'Express',
                      minDays: 1,
                      maxDays: 1,
                      price: { amountMinor: 7_000, currency: 'JOD' },
                      codAllowed: true,
                    },
                  ]
                : []),
            ],
          }
        : { shipsThere: false, rates: [] },
    );
  }
  if (method === 'GET') return Response.json(describe(cart));
  if (segments[0] === 'recover' || segments[0] === 'unsubscribe') {
    const known = body['token'] === FAKE_REMINDER_TOKEN;
    if (segments[0] === 'unsubscribe') return Response.json({ stopped: known });
    if (!known) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
    const restoredToken = `fake-restored-token-${'0'.repeat(23)}`;
    fakeCarts.set(restoredToken, {
      lines: new Map([[variants[0]?.variant.id ?? '', 2]]),
      note: null,
    });
    return Response.json({ cartToken: restoredToken, itemCount: 2 });
  }
  if (segments[0] === 'contact') {
    if (!cart) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
    fakeCheckoutContacts.push({ ...body, locale: url.searchParams.get('locale') });
    return Response.json({ saved: true });
  }
  if (segments[0] === 'lines' && segments[1] === undefined) {
    const variantId = String(body['variantId']);
    if (!variants.some((entry) => entry.variant.id === variantId)) {
      return Response.json({ error: { code: 'not_found', field: 'variantId' } }, { status: 404 });
    }
    if (variantId === 'v-sold-out') {
      return Response.json(
        { error: { code: 'out_of_stock', field: 'variantId' } },
        { status: 409 },
      );
    }
    let target = cart;
    let newToken: string | null = null;
    if (!target) {
      nextFakeCart += 1;
      newToken = `fake-cart-token-${String(nextFakeCart).padStart(27, '0')}`;
      target = { lines: new Map(), note: null };
      fakeCarts.set(newToken, target);
    }
    const held = target.lines.get(variantId) ?? 0;
    const kept = Math.min(3, held + Number(body['quantity']));
    target.lines.set(variantId, kept);
    return Response.json({
      token: newToken,
      added: { variantId, quantity: kept - held, adjusted: kept - held < Number(body['quantity']) },
      cart: describe(target),
    });
  }
  if (!cart) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  if (segments[0] === 'lines') {
    const quantity = Math.min(3, Number(body['quantity']));
    if (quantity === 0) cart.lines.delete(segments[1] ?? '');
    else cart.lines.set(segments[1] ?? '', quantity);
    return Response.json(describe(cart));
  }
  cart.note = typeof body['note'] === 'string' && body['note'] !== '' ? body['note'] : null;
  return Response.json(describe(cart));
}

/** The fake's orders, by tracking token; their code is always `123456`. */
export const fakeOrders = new Map<string, Record<string, unknown>>();

/**
 * Answers the checkout's order routes (P4-05): a quote with Standard (3 JOD) in Jordan, a card,
 * cash on delivery (2 JOD) and transfers; an order placed once per key, refused for a phone
 * without its country code; its code `123456`; a card order's payment (P5-05) through a fake
 * app at `https://pay.example`, its state as the test sets it, and cash on delivery instead.
 *
 * @param storeData - The store.
 * @param url - The request's URL.
 * @param init - The request.
 * @param body - Its JSON body.
 * @returns The response.
 */
function answerFakeCheckout(
  storeData: FakeStoreData,
  url: URL,
  init: RequestInit | undefined,
  body: Record<string, unknown>,
): Response {
  const headers = new Headers(init?.headers);
  const kind = url.pathname.split('/')[5];
  const action = url.pathname.split('/')[6];
  const cartToken = headers.get('x-cart-token');
  const cart = describeFakeCart(storeData, url, cartToken ? fakeCarts.get(cartToken) : undefined);
  const country =
    url.searchParams.get('country') ?? (typeof body['country'] === 'string' ? body['country'] : '');
  const rates =
    country === 'JO'
      ? [{ id: 'rate-standard', name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 }]
      : [];
  // A card first, as the store takes cards (P5-05).
  const payments = [
    { method: 'card', fee: 0 },
    ...(rates.length > 0 ? [{ method: 'cod', fee: 2_000 }] : []),
    { method: 'bank_transfer', fee: 0 },
  ];
  const chosen =
    url.searchParams.get('paymentMethod') ??
    (typeof body['paymentMethod'] === 'string' ? body['paymentMethod'] : 'cod');
  const payment = payments.find((item) => item.method === chosen) ?? payments[0];
  const blocked =
    cart.subtotal.currency !== cart.storeCurrency
      ? 'currency'
      : cart.lines.length === 0
        ? 'emptyCart'
        : null;
  const totals =
    rates[0] && payment && blocked === null
      ? {
          subtotal: cart.subtotal.amountMinor,
          shipping: 3_000,
          codFee: payment.fee,
          tax: 0,
          taxIncluded: true,
          total: cart.subtotal.amountMinor + 3_000 + payment.fee,
        }
      : null;
  if (kind === 'checkout') {
    return Response.json({
      cart,
      blocked,
      form: {
        contactMethod: 'phoneOrEmail',
        companyField: 'hidden',
        postalCodeField: 'optional',
        orderNotes: true,
        codConfirmation: true,
        countries: ['JO'],
      },
      currency: 'JOD',
      shipsThere: rates.length > 0,
      rates,
      rateId: rates[0]?.id ?? null,
      payments,
      paymentMethod: payment?.method ?? null,
      totals,
    });
  }
  if (kind === 'orders') {
    if (!String(body['phone']).startsWith('+')) {
      return Response.json({ error: { code: 'validation', field: 'phone' } }, { status: 400 });
    }
    if (!totals) return Response.json({ error: { code: 'empty_cart' } }, { status: 409 });
    // A store at its monthly limit before verification (P5-03).
    if (body['email'] === 'limit@example.com') {
      return Response.json({ error: { code: 'order_limit_reached' } }, { status: 409 });
    }
    const key = String(body['idempotencyKey']);
    const trackingToken = `fake-order-${key}`.padEnd(43, 'x').slice(0, 43);
    if (!fakeOrders.has(trackingToken)) {
      if (cartToken) fakeCarts.delete(cartToken);
      fakeOrders.set(trackingToken, {
        number: 1000 + fakeOrders.size + 1,
        status:
          chosen === 'bank_transfer' || chosen === 'card' ? 'awaiting_payment' : 'unconfirmed',
        paymentMethod: chosen,
        paymentStatus: 'pending',
        currency: 'JOD',
        totals,
        email: body['email'] ?? null,
        shippingAddress: {
          firstName: body['firstName'],
          lastName: body['lastName'],
          company: null,
          address1: body['address1'],
          address2: null,
          city: body['city'],
          region: body['region'] ?? null,
          postalCode: null,
          country,
          phone: body['phone'],
        },
        shippingRate: { rateId: 'rate-standard', name: 'Standard', minDays: 2, maxDays: 3 },
        note: null,
        lines: cart.lines.map((line) => ({
          productTitle: line.productTitle,
          variantTitle: line.title || null,
          quantity: line.quantity,
          unitPrice: line.price.amount.amountMinor,
          lineTotal: line.lineTotal?.amountMinor ?? 0,
        })),
        createdAt: '2026-12-23T10:24:00.000Z',
        confirmedAt: null,
        bankTransfer:
          chosen === 'bank_transfer'
            ? {
                bankName: 'Arab Bank',
                accountHolder: 'Urban Threads',
                iban: 'JO94CBJO0010000000000131000302',
                cliqAlias: 'URBAN',
                cancelAfterDays: 3,
              }
            : null,
        confirmation:
          chosen === 'bank_transfer' || chosen === 'card'
            ? null
            : { recipientMask: '+962•••••0000', resendAt: '2000-01-01T00:00:00.000Z' },
      });
    }
    const order = fakeOrders.get(trackingToken) ?? {};
    return Response.json(
      {
        orderId: 'order-1',
        number: order['number'],
        status: order['status'],
        trackingToken,
        confirmation: null,
      },
      { status: 201 },
    );
  }
  const order = fakeOrders.get(headers.get('x-order-token') ?? '');
  if (!order) return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  if (action === 'confirm') {
    if (body['code'] !== '123456') {
      return Response.json({ error: { code: 'code_invalid' } }, { status: 422 });
    }
    order['status'] = 'confirmed';
    order['confirmation'] = null;
    return Response.json({ status: 'confirmed' });
  }
  if (action === 'code') {
    return Response.json({ error: { code: 'too_soon' } }, { status: 429 });
  }
  if (action === 'payment' || action === 'cash-on-delivery') {
    return answerFakeCardPayment(order, action, init?.method ?? 'GET', body);
  }
  return Response.json(order);
}

/** The fake payment app's origin (P5-05). */
export const FAKE_PAYMENT_ORIGIN = 'https://pay.example';

/**
 * Answers a card order's payment routes (P5-05): its start (fields or the app's page, the
 * return address kept on the order as `fakeReturnUrl`; `fakeApp` set to `none` or `redirect`
 * for no app or an app's own page only), its state (`fakePaymentState`, as the test sets it),
 * and cash on delivery instead.
 *
 * @param order - The fake order.
 * @param action - `payment` or `cash-on-delivery`.
 * @param method - The request's method.
 * @param body - Its JSON body.
 * @returns The response.
 */
function answerFakeCardPayment(
  order: Record<string, unknown>,
  action: 'payment' | 'cash-on-delivery',
  method: string,
  body: Record<string, unknown>,
): Response {
  const awaiting = order['paymentMethod'] === 'card' && order['status'] === 'awaiting_payment';
  if (action === 'cash-on-delivery') {
    if (!awaiting) return Response.json({ error: { code: 'invalid_state' } }, { status: 409 });
    order['paymentMethod'] = 'cod';
    order['status'] = 'unconfirmed';
    order['confirmation'] = {
      recipientMask: '+962•••••0000',
      resendAt: '2000-01-01T00:00:00.000Z',
    };
    return Response.json({ codeSent: true });
  }
  if (order['paymentMethod'] !== 'card') {
    return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  }
  if (method === 'GET') {
    return Response.json(
      order['fakePaymentState'] ?? { status: 'pending', failureCode: null, paid: false, awaiting },
    );
  }
  if (!awaiting) return Response.json({ error: { code: 'invalid_state' } }, { status: 409 });
  // No app takes cards now, or the store's app takes them on its own page only (PayPal).
  if (order['fakeApp'] === 'none') {
    return Response.json({ error: { code: 'unavailable' } }, { status: 409 });
  }
  order['fakeReturnUrl'] = body['returnUrl'];
  if (order['fakeApp'] === 'redirect') {
    return Response.json({ kind: 'redirect', url: `${FAKE_PAYMENT_ORIGIN}/checkout/pay_1` });
  }
  return Response.json(
    body['fields'] === true
      ? {
          kind: 'fields',
          origin: FAKE_PAYMENT_ORIGIN,
          fieldsUrl: `${FAKE_PAYMENT_ORIGIN}/fields/pay_1?secret=cs_1`,
        }
      : { kind: 'redirect', url: `${FAKE_PAYMENT_ORIGIN}/checkout/pay_1?secret=cs_1` },
  );
}
