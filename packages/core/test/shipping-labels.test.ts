// Labels, tracking and cash remittance (docs/tasks/P5-08-shipping-interface.md, part 1c): a
// shipment bought with a label from the store's carrier (its number, links, cost and the cash
// to collect), nothing shipped when the carrier refuses; the carrier's signed webhook, each
// event once, moving the shipment and delivering it (a cash-on-delivery order is then paid);
// its remittance marking the shipment; and the payouts page's cash not remitted yet.
import { signWebhookBody, WEBHOOK_SIGNATURE_HEADER } from '@zkzok/app-sdk/connections';
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addStoreApp, connectApp } from '../src/modules/apps/index.ts';
import {
  applyShipmentRemittance,
  applyShipmentTracking,
  createOrderFulfillment,
  findStoreOrder,
  readCodRemittanceOverview,
  readOrderLabelQuotes,
} from '../src/modules/orders/index.ts';
import { orderFulfillments } from '../src/modules/orders/schema.ts';
import {
  ShippingError,
  createSimulatedShippingRegistry,
  handleShippingWebhook,
  type ShippingCarrierDependencies,
} from '../src/modules/shipping/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import {
  createOrderShop,
  placeShopConfirmedOrder,
  readOrderLineId,
  readShopOwner,
  readShopShirtLevel,
  type OrderShop,
} from './order-harness.ts';
import { TEST_CIPHER } from './payment-harness.ts';
import { client } from './store-harness.ts';

/**
 * A time after the label was bought (now): the carrier's events come later.
 *
 * @param hours - Hours from now.
 * @returns The time, as the carrier writes it.
 */
function inHours(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

/** The simulator's webhook secret in these tests. */
const WEBHOOK_SECRET = 'whsec_shipping_test';

/**
 * The carrier services with the simulator.
 *
 * @returns The dependencies.
 */
function createShippingDeps(): ShippingCarrierDependencies {
  return {
    database: client,
    cipher: TEST_CIPHER,
    webhookBaseUrl: 'https://api.zkzok.test',
    carriers: createSimulatedShippingRegistry({
      publicUrl: 'https://shipping.zkzok.test',
      webhookSecret: WEBHOOK_SECRET,
    }),
  };
}

/**
 * The orders shop with Aramex connected, and a confirmed cash-on-delivery order of a shirt.
 *
 * @param shipping - The carrier services.
 * @param apiKey - The carrier key to connect with.
 * @returns The shop and the order.
 */
async function createShippingShop(
  shipping: ShippingCarrierDependencies,
  apiKey = 'ship_test_sim_FAKEa1b2',
) {
  const shop = await createOrderShop();
  await addStoreApp(client, shop.owner, shop.storeId, 'aramex', 'free');
  await connectApp(
    { ...shipping, connectors: shipping.carriers },
    shop.owner,
    shop.storeId,
    'aramex',
    {
      mode: 'test',
      credentials: { accountNumber: '772001', apiKey },
    },
  );
  const order = await placeShopConfirmedOrder(shop, [[shop.shirt, 1]]);
  return { shop, order };
}

/**
 * Ships a shop's order whole with a label.
 *
 * @param shop - The shop.
 * @param orderId - The order.
 * @param lineId - Its line.
 * @param shipping - The carrier services, or none.
 * @returns The order.
 */
function shipWithLabel(
  shop: OrderShop,
  orderId: string,
  lineId: string,
  shipping?: ShippingCarrierDependencies,
) {
  return createOrderFulfillment(
    client,
    readShopOwner(shop),
    shop.storeId,
    orderId,
    {
      locationId: shop.warehouseId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
      label: {
        appId: 'aramex',
        service: 'express',
        weightGrams: 800,
        idempotencyKey: `label-${orderId}`,
      },
    },
    shipping,
  );
}

/**
 * Sends a carrier's signed webhook to the store, as the simulator does.
 *
 * @param shipping - The carrier services.
 * @param storeId - The store.
 * @param event - The event's body.
 * @param secret - The signing secret.
 * @returns What was done.
 */
function sendCarrierEvent(
  shipping: ShippingCarrierDependencies,
  storeId: string,
  event: Record<string, unknown>,
  secret = WEBHOOK_SECRET,
) {
  const body = JSON.stringify(event);
  return handleShippingWebhook(
    {
      ...shipping,
      applyTracking: async (store, update) => {
        await applyShipmentTracking(client, store, update);
      },
      applyRemittance: async (store, remittance) => {
        await applyShipmentRemittance(client, store, remittance);
      },
    },
    'aramex',
    storeId,
    new Headers({ [WEBHOOK_SIGNATURE_HEADER]: signWebhookBody(secret, body) }),
    body,
  );
}

describe('a shipment with a label', () => {
  it('prices the label with each connected carrier, cheapest first', async () => {
    const shipping = createShippingDeps();
    const { shop, order } = await createShippingShop(shipping);
    const quoted = await readOrderLabelQuotes(
      client,
      shop.owner,
      shop.storeId,
      order.id,
      { locationId: shop.warehouseId, packageId: null, weightGrams: 800 },
      shipping,
    );
    expect(quoted.codAmount).toBe(order.totals.total);
    expect(quoted.quotes.map((quote) => [quote.serviceName, quote.amount])).toEqual([
      ['Standard', 3_000],
      ['Express', 5_000],
    ]);
    await expect(
      readOrderLabelQuotes(
        client,
        shop.owner,
        shop.storeId,
        order.id,
        { locationId: shop.warehouseId, packageId: null, weightGrams: 0 },
        shipping,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'weightGrams' });
  });

  it('buys the label, keeps its number, links and cost, and the cash to collect', async () => {
    const shipping = createShippingDeps();
    const { shop, order } = await createShippingShop(shipping);
    const shipped = await shipWithLabel(
      shop,
      order.id,
      readOrderLineId(order, shop.shirt),
      shipping,
    );
    const [shipment] = shipped.fulfillments;
    expect(shipment).toMatchObject({
      carrier: 'Aramex',
      carrierAppId: 'aramex',
      trackingNumber: expect.stringMatching(/^SIM\d+$/u) as unknown,
      trackingUrl: expect.stringMatching(
        /^https:\/\/shipping\.zkzok\.test\/track\/SIM/u,
      ) as unknown,
      labelUrl: expect.stringMatching(/\.pdf$/u) as unknown,
      trackingStatus: 'labelCreated',
      codAmount: order.totals.total,
      remittedAt: null,
    });
    // A domestic express parcel of 0.8 kg: 5 JOD.
    expect(shipment?.labelCost).toBe(5_000);
    expect(await readShopShirtLevel(shop)).toMatchObject({ onHand: 2 });
  });

  it('ships nothing when the carrier refuses, or without a carrier to ask', async () => {
    const shipping = createShippingDeps();
    const { shop, order } = await createShippingShop(shipping, 'ship_test_sim_FAKEdown1');
    const lineId = readOrderLineId(order, shop.shirt);
    await expect(shipWithLabel(shop, order.id, lineId, shipping)).rejects.toMatchObject({
      code: 'CARRIER_FAILED',
    });
    await expect(shipWithLabel(shop, order.id, lineId)).rejects.toMatchObject({
      code: 'VALIDATION',
      field: 'label',
    });
    const unchanged = await findStoreOrder(client, shop.owner, shop.storeId, order.id);
    expect(unchanged.fulfillments).toEqual([]);
    expect(await readShopShirtLevel(shop)).toMatchObject({ onHand: 3 });
  });
});

describe('the carrier’s webhook', () => {
  it('moves the shipment, delivers it, takes each event once and refuses a forged one', async () => {
    const shipping = createShippingDeps();
    const { shop, order } = await createShippingShop(shipping);
    const shipped = await shipWithLabel(
      shop,
      order.id,
      readOrderLineId(order, shop.shirt),
      shipping,
    );
    const [row] = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .select({ shipmentRef: orderFulfillments.shipmentRef })
        .from(orderFulfillments)
        .where(eq(orderFulfillments.id, shipped.fulfillments[0]?.id ?? '')),
    );
    const ref = row?.shipmentRef ?? '';
    const event = (id: string, status: string, occurredAt: string) => ({
      id,
      type: `shipment.${status}`,
      tracking: { shipmentRef: ref, status, occurredAt },
    });
    await expect(
      sendCarrierEvent(
        shipping,
        shop.storeId,
        event('evt_1', 'inTransit', inHours(2)),
        'whsec_forged',
      ),
    ).rejects.toThrow(ShippingError);
    expect(
      await sendCarrierEvent(shipping, shop.storeId, event('evt_1', 'inTransit', inHours(2))),
    ).toBe('handled');
    expect(
      await sendCarrierEvent(shipping, shop.storeId, event('evt_1', 'inTransit', inHours(2))),
    ).toBe('duplicate');
    // An update that happened before the last one changes nothing.
    await sendCarrierEvent(shipping, shop.storeId, event('evt_0', 'labelCreated', inHours(1)));
    const moving = await findStoreOrder(client, shop.owner, shop.storeId, order.id);
    expect(moving.fulfillments[0]).toMatchObject({
      trackingStatus: 'inTransit',
      status: 'shipped',
    });
    await sendCarrierEvent(shipping, shop.storeId, event('evt_2', 'delivered', inHours(9)));
    const delivered = await findStoreOrder(client, shop.owner, shop.storeId, order.id);
    expect(delivered).toMatchObject({ paymentStatus: 'paid' });
    expect(delivered.fulfillments[0]).toMatchObject({
      trackingStatus: 'delivered',
      status: 'delivered',
    });

    // The courier's cash waits until its carrier remits it.
    expect((await readCodRemittanceOverview(client, shop.owner, shop.storeId)).waiting).toEqual([
      { currency: 'JOD', amount: order.totals.total, count: 1 },
    ]);
    await sendCarrierEvent(shipping, shop.storeId, {
      id: 'evt_3',
      type: 'remittance.paid',
      remittance: {
        batchRef: 'RMT-1',
        amount: order.totals.total,
        currency: 'JOD',
        remittedAt: '2026-12-30T09:00:00Z',
        shipments: [{ shipmentRef: ref, amount: order.totals.total }],
      },
    });
    const overview = await readCodRemittanceOverview(client, shop.owner, shop.storeId);
    expect(overview.waiting).toEqual([]);
    expect(overview.shipments).toEqual([
      expect.objectContaining({ orderNumber: order.number, remittanceBatch: 'RMT-1' }),
    ]);
  });

  it('refuses an app the store has not connected', async () => {
    const shipping = createShippingDeps();
    const shop = await createOrderShop();
    await expect(
      sendCarrierEvent(shipping, shop.storeId, { id: 'evt_x', type: 'x' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('labels and the couriers’ cash in GraphQL', () => {
  it('ships with a label and reads the cash not remitted yet', async () => {
    // Connected through GraphQL: its keys are sealed with the API's own cipher.
    const shop = await createOrderShop();
    await addStoreApp(client, shop.owner, shop.storeId, 'aramex', 'free');
    readData(
      await runAs(
        shop.owner,
        `mutation ($storeId: ID!) {
          connectApp(storeId: $storeId, appId: "aramex", mode: test, credentials: [
            { name: "accountNumber", value: "772001" },
            { name: "apiKey", value: "ship_test_sim_FAKEa1b2" }
          ]) { appId }
        }`,
        { storeId: shop.storeId },
      ),
    );
    const order = await placeShopConfirmedOrder(shop, [[shop.shirt, 1]]);
    const shipped = readData<{ createOrderFulfillment: { fulfillments: unknown[] } }>(
      await runAs(
        shop.owner,
        `mutation ($storeId: ID!, $orderId: ID!, $input: OrderFulfillmentInput!) {
          createOrderFulfillment(storeId: $storeId, orderId: $orderId, input: $input) {
            fulfillments { carrier carrierAppId trackingStatus codAmount labelCost }
          }
        }`,
        {
          storeId: shop.storeId,
          orderId: order.id,
          input: {
            locationId: shop.warehouseId,
            lines: [{ orderLineId: readOrderLineId(order, shop.shirt), quantity: 1 }],
            label: {
              appId: 'aramex',
              service: 'standard',
              weightGrams: 800,
              idempotencyKey: `label-${order.id}`,
            },
            notifyCustomer: false,
          },
        },
      ),
    ).createOrderFulfillment;
    expect(shipped.fulfillments).toEqual([
      {
        carrier: 'Aramex',
        carrierAppId: 'aramex',
        trackingStatus: 'labelCreated',
        codAmount: order.totals.total,
        labelCost: 3_000,
      },
    ]);
    const overview = readData<{
      storeCodRemittances: { waiting: unknown[]; shipments: unknown[] };
    }>(
      await runAs(
        shop.owner,
        `query ($storeId: ID!) {
          storeCodRemittances(storeId: $storeId) {
            waiting { currency amount count }
            shipments { orderNumber carrier amount currency deliveredAt remittedAt }
          }
        }`,
        { storeId: shop.storeId },
      ),
    ).storeCodRemittances;
    expect(overview).toEqual({
      waiting: [],
      shipments: [
        {
          orderNumber: order.number,
          carrier: 'Aramex',
          amount: order.totals.total,
          currency: 'JOD',
          deliveredAt: null,
          remittedAt: null,
        },
      ],
    });
  });
});
