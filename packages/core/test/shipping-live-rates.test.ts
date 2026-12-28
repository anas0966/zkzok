// Live shipping rates and the store's boxes (docs/tasks/P5-08-shipping-interface.md, part 1b):
// a shipping app connected with the merchant's own keys prices a live rate at checkout from the
// cart's weight in the default box; the order is placed at that price and records its carrier;
// a carrier that fails or is late gives the backup price, or hides the rate without one; an
// answer is reused for the same parcel; and the boxes keep exactly one default.
import type { ShippingAppConnector } from '@zkzok/app-sdk/shipping';
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addStoreApp, connectApp } from '../src/modules/apps/index.ts';
import { productVariants } from '../src/modules/catalog/index.ts';
import {
  calculateCheckoutQuote,
  createOrder,
  findStoreOrder,
  type OrderDependencies,
} from '../src/modules/orders/index.ts';
import {
  ShippingError,
  createSimulatedShippingRegistry,
  deleteShippingPackage,
  listShippingPackages,
  listShippingZones,
  calculateSimulatedParcelRates,
  calculateLiveShippingRates,
  saveShippingPackage,
  saveShippingZone,
  type ShippingAppRegistry,
  type ShippingCarrierDependencies,
} from '../src/modules/shipping/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  type OrderShop,
} from './order-harness.ts';
import { TEST_CIPHER } from './payment-harness.ts';
import { client } from './store-harness.ts';

/** The simulator's test keys for a carrier (`down` in the key fails every call). */
const CARRIER_KEYS = { accountNumber: '772001', apiKey: 'ship_test_sim_FAKEa1b2' };

/**
 * The carrier services' dependencies with a registry.
 *
 * @param carriers - The shipping apps' connectors.
 * @param quoteTimeoutMs - How long a live rate waits.
 * @returns The dependencies.
 */
function createShippingDeps(
  carriers: ShippingAppRegistry,
  quoteTimeoutMs?: number,
): ShippingCarrierDependencies {
  return {
    database: client,
    cipher: TEST_CIPHER,
    webhookBaseUrl: 'https://api.zkzok.test',
    carriers,
    quoteTimeoutMs,
  };
}

/**
 * The simulator's registry, fresh for each test (its answers are reused per registry).
 *
 * @returns The registry.
 */
function createSimulator(): ShippingAppRegistry {
  return createSimulatedShippingRegistry({
    publicUrl: 'https://shipping.zkzok.test',
    webhookSecret: 'whsec_shipping_test',
  });
}

/**
 * The order dependencies pricing live rates with a carrier registry.
 *
 * @param shipping - The carrier services' dependencies.
 * @returns The dependencies.
 */
function createLiveOrderDeps(shipping: ShippingCarrierDependencies): OrderDependencies {
  return {
    ...ORDER_DEPS,
    calculateLiveRates: (storeId, rates, order) =>
      calculateLiveShippingRates(shipping, storeId, rates, order),
  };
}

/**
 * The orders shop with a 1.5 kg shirt, Aramex installed and connected, and Jordan's zone
 * offering Standard (3 JOD), Aramex Express (live, 7 JOD backup) and Aramex Standard (live,
 * no backup).
 *
 * @param shipping - The carrier services' dependencies.
 * @param apiKey - The carrier key to connect with.
 * @returns The shop and its rates' ids.
 */
async function createLiveRateShop(
  shipping: ShippingCarrierDependencies,
  apiKey = CARRIER_KEYS.apiKey,
): Promise<OrderShop & { readonly express: string; readonly ground: string }> {
  const shop = await createOrderShop();
  await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
    tx.update(productVariants).set({ weightGrams: 1500 }).where(eq(productVariants.id, shop.shirt)),
  );
  await addStoreApp(client, shop.owner, shop.storeId, 'aramex', 'free');
  await connectApp(
    { ...shipping, connectors: shipping.carriers },
    shop.owner,
    shop.storeId,
    'aramex',
    {
      mode: 'test',
      credentials: { ...CARRIER_KEYS, apiKey },
    },
  );
  const [zone] = await listShippingZones(client, shop.owner, shop.storeId);
  const saved = await saveShippingZone(client, shop.owner, shop.storeId, zone?.id ?? null, {
    name: 'Jordan',
    countries: ['JO'],
    codEnabled: true,
    codFee: 2_000,
    rates: [
      { name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 },
      {
        name: 'Aramex Express',
        price: 0,
        carrier: { appId: 'aramex', service: 'express', fallbackPrice: 7_000 },
      },
      { name: 'Aramex Standard', price: 0, carrier: { appId: 'aramex', service: 'standard' } },
    ],
  });
  const [fixed, express, ground] = saved.rates;
  return {
    ...shop,
    rateId: fixed?.id ?? '',
    express: express?.id ?? '',
    ground: ground?.id ?? '',
  };
}

describe('the carrier simulator', () => {
  it('prices by started kilogram, three times over across a border', () => {
    const request = {
      origin: { country: 'JO', region: null, city: null, postalCode: null },
      destination: { country: 'JO', region: 'JO-AM', city: null, postalCode: null },
      parcel: { weightGrams: 2100, lengthCm: 30, widthCm: 20, heightCm: 10 },
      currency: 'JOD',
      codAmount: null,
    };
    const services = [
      { code: 'express', name: 'Express', base: 5, perKg: 1, minDays: 1, maxDays: 1 },
    ];
    expect(calculateSimulatedParcelRates(services, request)).toEqual([
      { service: 'express', amount: 7_000, currency: 'JOD', minDays: 1, maxDays: 1 },
    ]);
    expect(
      calculateSimulatedParcelRates(services, {
        ...request,
        currency: 'USD',
        destination: { ...request.destination, country: 'SA' },
      })[0],
    ).toMatchObject({ amount: 2_100, minDays: 3, maxDays: 4 });
  });
});

describe('live rates at checkout', () => {
  it('prices the live rates from the cart’s weight, and places the order at that price', async () => {
    const shipping = createShippingDeps(createSimulator());
    const shop = await createLiveRateShop(shipping);
    const deps = createLiveOrderDeps(shipping);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const quote = await calculateCheckoutQuote(deps, shop.storeId, token, {
      country: 'JO',
      region: 'JO-AM',
    });
    // 1.5 kg in no box: two started kilograms. Express 5 + 1, Standard 3 + 1 JOD.
    expect(quote.rates).toEqual([
      { id: shop.rateId, name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 },
      { id: shop.express, name: 'Aramex Express', minDays: 1, maxDays: 1, price: 6_000 },
      { id: shop.ground, name: 'Aramex Standard', minDays: 2, maxDays: 3, price: 4_000 },
    ]);
    const placed = await createOrder(
      deps,
      shop.storeId,
      token,
      buildShopOrderInput(shop, { rateId: shop.express }),
    );
    const order = await findStoreOrder(client, shop.owner, shop.storeId, placed.orderId);
    expect(order).toMatchObject({
      totals: { shipping: 6_000 },
      shippingRate: {
        rateId: shop.express,
        name: 'Aramex Express',
        carrier: { appId: 'aramex', service: 'express', live: true },
      },
    });
  });

  it('weighs the default box with the goods', async () => {
    const shipping = createShippingDeps(createSimulator());
    const shop = await createLiveRateShop(shipping);
    await saveShippingPackage(client, shop.owner, shop.storeId, null, {
      name: 'Small box',
      lengthCm: 30,
      widthCm: 20,
      heightCm: 10,
      weightGrams: 600,
    });
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const quote = await calculateCheckoutQuote(createLiveOrderDeps(shipping), shop.storeId, token, {
      country: 'JO',
    });
    // 1.5 kg and a 0.6 kg box: three started kilograms.
    expect(quote.rates.find((rate) => rate.id === shop.express)?.price).toBe(7_000);
  });

  it('shows the backup price when the carrier fails, and hides a live rate without one', async () => {
    const shipping = createShippingDeps(createSimulator());
    const shop = await createLiveRateShop(shipping, 'ship_test_sim_FAKEdown1');
    const deps = createLiveOrderDeps(shipping);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const quote = await calculateCheckoutQuote(deps, shop.storeId, token, { country: 'JO' });
    expect(quote.rates.map((rate) => [rate.id, rate.price])).toEqual([
      [shop.rateId, 3_000],
      [shop.express, 7_000],
    ]);
    // The hidden rate cannot be ordered.
    await expect(
      createOrder(deps, shop.storeId, token, buildShopOrderInput(shop, { rateId: shop.ground })),
    ).rejects.toMatchObject({ code: 'SHIPPING_UNAVAILABLE' });
    const placed = await createOrder(
      deps,
      shop.storeId,
      token,
      buildShopOrderInput(shop, { rateId: shop.express }),
    );
    expect(
      (await findStoreOrder(client, shop.owner, shop.storeId, placed.orderId)).shippingRate,
    ).toMatchObject({ carrier: { appId: 'aramex', service: 'express', live: false } });
  });

  it('gives a late carrier up after the time limit, and the checkout without a quoter the backup', async () => {
    const simulator = createSimulator();
    const slow: ShippingAppRegistry = (appId) => {
      const connector = simulator(appId);
      if (!connector) return null;
      return {
        ...connector,
        createCarrier: (connection) => ({
          ...connector.createCarrier(connection),
          quoteRates: () => new Promise(() => undefined),
        }),
      } satisfies ShippingAppConnector;
    };
    const shipping = createShippingDeps(slow, 50);
    const shop = await createLiveRateShop(shipping);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const started = Date.now();
    const quote = await calculateCheckoutQuote(createLiveOrderDeps(shipping), shop.storeId, token, {
      country: 'JO',
    });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(quote.rates.map((rate) => rate.price)).toEqual([3_000, 7_000]);
    const offline = await calculateCheckoutQuote(ORDER_DEPS, shop.storeId, token, {
      country: 'JO',
    });
    expect(offline.rates.map((rate) => rate.price)).toEqual([3_000, 7_000]);
  });

  it('asks the carrier once for the same parcel and destination', async () => {
    const simulator = createSimulator();
    let asked = 0;
    const counting: ShippingAppRegistry = (appId) => {
      const connector = simulator(appId);
      if (!connector) return null;
      return {
        ...connector,
        createCarrier: (connection) => {
          const carrier = connector.createCarrier(connection);
          return {
            ...carrier,
            quoteRates: (request) => {
              asked += 1;
              return carrier.quoteRates(request);
            },
          };
        },
      };
    };
    const shipping = createShippingDeps(counting);
    const shop = await createLiveRateShop(shipping);
    const deps = createLiveOrderDeps(shipping);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const where = { country: 'JO', region: 'JO-AM' };
    await calculateCheckoutQuote(deps, shop.storeId, token, where);
    await calculateCheckoutQuote(deps, shop.storeId, token, where);
    await createOrder(
      deps,
      shop.storeId,
      token,
      buildShopOrderInput(shop, { rateId: shop.express }),
    );
    expect(asked).toBe(1);
  });
});

describe('a live rate in the zone editor', () => {
  it('keeps its carrier and backup price, and refuses an app that is not a carrier', async () => {
    const shipping = createShippingDeps(createSimulator());
    const shop = await createLiveRateShop(shipping);
    const [zone] = await listShippingZones(client, shop.owner, shop.storeId);
    expect(zone?.rates.map((rate) => rate.carrier)).toEqual([
      null,
      { appId: 'aramex', service: 'express', fallbackPrice: 7_000 },
      { appId: 'aramex', service: 'standard', fallbackPrice: null },
    ]);
    const save = (appId: string, service = 'express') =>
      saveShippingZone(client, shop.owner, shop.storeId, zone?.id ?? null, {
        name: 'Jordan',
        countries: ['JO'],
        rates: [{ name: 'Live', price: 0, carrier: { appId, service } }],
      });
    await expect(save('stripe')).rejects.toMatchObject({
      code: 'VALIDATION',
      field: 'rates.0.carrier',
    });
    await expect(save('aramex', 'Express Plus')).rejects.toMatchObject({
      code: 'VALIDATION',
      field: 'rates.0.carrier',
    });
  });
});

describe('the store’s boxes', () => {
  it('keeps one default: the first box, the one marked, the next when it goes', async () => {
    const shop = await createOrderShop();
    const box = (name: string, isDefault?: boolean) => ({
      name,
      lengthCm: 35,
      widthCm: 45,
      heightCm: 2,
      weightGrams: 50,
      ...(isDefault === undefined ? {} : { isDefault }),
    });
    const mailer = await saveShippingPackage(
      client,
      shop.owner,
      shop.storeId,
      null,
      box('Poly mailer'),
    );
    expect(mailer.isDefault).toBe(true);
    const small = await saveShippingPackage(
      client,
      shop.owner,
      shop.storeId,
      null,
      box('Small box', true),
    );
    expect(
      (await listShippingPackages(client, shop.owner, shop.storeId)).map((row) => [
        row.name,
        row.isDefault,
      ]),
    ).toEqual([
      ['Small box', true],
      ['Poly mailer', false],
    ]);
    await deleteShippingPackage(client, shop.owner, shop.storeId, small.id);
    expect((await listShippingPackages(client, shop.owner, shop.storeId))[0]).toMatchObject({
      name: 'Poly mailer',
      isDefault: true,
    });
    await expect(
      saveShippingPackage(client, shop.owner, shop.storeId, null, {
        ...box('Huge'),
        lengthCm: 301,
      }),
    ).rejects.toThrow(ShippingError);
    await expect(
      deleteShippingPackage(client, shop.owner, shop.storeId, small.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('shipping apps in GraphQL', () => {
  it('lists the connected carriers with their services, and saves a box and a live rate', async () => {
    const shop = await createOrderShop();
    const { owner, storeId } = shop;
    await addStoreApp(client, owner, storeId, 'aramex', 'free');
    const connected = await runAs(
      owner,
      `mutation ($storeId: ID!) {
        connectApp(storeId: $storeId, appId: "aramex", mode: test, credentials: [
          { name: "accountNumber", value: "772001" },
          { name: "apiKey", value: "ship_test_sim_FAKEa1b2" }
        ]) { appId category publicKey secretHint }
      }`,
      { storeId },
    );
    expect(readData<{ connectApp: unknown }>(connected).connectApp).toEqual({
      appId: 'aramex',
      category: 'shipping',
      publicKey: '772001',
      secretHint: 'a1b2',
    });
    const read = readData<{ storeCarriers: unknown; appConnections: unknown[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) {
          storeCarriers(storeId: $storeId) { appId appName mode status services { code name } }
          appConnections(storeId: $storeId, category: payments) { appId }
        }`,
        { storeId },
      ),
    );
    expect(read.storeCarriers).toEqual([
      {
        appId: 'aramex',
        appName: 'Aramex',
        mode: 'test',
        status: 'connected',
        services: [
          { code: 'standard', name: 'Standard' },
          { code: 'express', name: 'Express' },
        ],
      },
    ]);
    // A carrier is not one of the payment apps.
    expect(read.appConnections).toEqual([]);
    const box = readData<{ saveShippingPackage: { id: string; isDefault: boolean } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) {
          saveShippingPackage(storeId: $storeId, input: {
            name: "Poly mailer", lengthCm: 35, widthCm: 45, heightCm: 2, weightGrams: 50
          }) { id isDefault }
        }`,
        { storeId },
      ),
    ).saveShippingPackage;
    expect(box.isDefault).toBe(true);
    const zones = readData<{ storeShippingZones: { id: string }[] }>(
      await runAs(owner, `query ($storeId: ID!) { storeShippingZones(storeId: $storeId) { id } }`, {
        storeId,
      }),
    ).storeShippingZones;
    const saved = readData<{ saveShippingZone: { rates: unknown[] } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $zoneId: ID) {
          saveShippingZone(storeId: $storeId, zoneId: $zoneId, input: {
            name: "Jordan", countries: ["JO"],
            rates: [{ name: "Aramex", price: 0, carrier: { appId: "aramex", service: "express", fallbackPrice: 7000 } }]
          }) { rates { price carrier { appId service fallbackPrice } } }
        }`,
        { storeId, zoneId: zones[0]?.id },
      ),
    ).saveShippingZone;
    expect(saved.rates).toEqual([
      { price: 0, carrier: { appId: 'aramex', service: 'express', fallbackPrice: 7_000 } },
    ]);
    expect(
      readData<{ deleteShippingPackage: string }>(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $packageId: ID!) { deleteShippingPackage(storeId: $storeId, packageId: $packageId) }`,
          { storeId, packageId: box.id },
        ),
      ).deleteShippingPackage,
    ).toBe(box.id);
  });
});
