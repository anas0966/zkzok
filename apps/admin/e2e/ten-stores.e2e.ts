// Phase 4's done criterion (docs/tasks/P4-000-phase-4-analysis.md §5; P4-13): ten stores sell
// from the cart to the order's shipment against the real API, worker and database. Each store
// has its own owner, a product with 3 units in a shop, shipping and payments; a shopper fills a cart and orders through
// the checkout routes the storefront uses; the owner confirms the order and ships it from the
// store's location; it ends fulfilled, and every store's order stays its own.
import { expect, test } from '@playwright/test';
import { readTestMatrix } from '@zkzok/testing';
import { createProductAsNewUser, requestGraphqlAsPage, createPageGraphql } from './session.ts';
import { createStockedLocation, placeCartOrder } from './shop-orders.ts';
import { configureStoreSales, startShopperCart } from '@zkzok/testing';

/** How many stores sell. */
const STORES = 10;

test('ten stores sell from the cart to the shipment', async ({ page }, testInfo) => {
  // Once: the criterion is about the stores, not the browsers.
  test.skip(
    readTestMatrix(testInfo.project.name).locale !== 'ar' ||
      testInfo.project.name.startsWith('pixel'),
  );
  test.setTimeout(STORES * 30_000);
  const sold: { storeId: string; number: number }[] = [];
  for (let index = 0; index < STORES; index += 1) {
    const { storeId, variantIds } = await createProductAsNewUser(page, {
      title: `Linen Shirt ${String(index + 1)}`,
      status: 'active',
      variants: [{ sku: `LS-${String(index + 1)}`, priceMinor: 49_000 }],
    });
    const variantId = variantIds[0] ?? '';
    await createStockedLocation(page, storeId, variantId, 'Abdoun', 3);
    await configureStoreSales(createPageGraphql(page), storeId);
    const cartToken = await startShopperCart(page.request, storeId, variantId);
    const number = await placeCartOrder(page, storeId, cartToken, {
      firstName: `Shopper ${String(index + 1)}`,
      paymentMethod: 'cod',
    });
    const { storeOrders } = (await requestGraphqlAsPage(
      page,
      'query ($storeId: ID!) { storeOrders(storeId: $storeId) { items { id number } } }',
      { storeId },
    )) as { storeOrders: { items: { id: string; number: number }[] } };
    // Its own store holds its order alone.
    expect(storeOrders.items.map((order) => order.number)).toEqual([number]);
    const orderId = storeOrders.items[0]?.id ?? '';
    await requestGraphqlAsPage(
      page,
      'mutation ($storeId: ID!, $orderId: ID!) { confirmOrderManually(storeId: $storeId, orderId: $orderId) { id } }',
      { storeId, orderId },
    );
    const { orderFulfillmentLocations } = (await requestGraphqlAsPage(
      page,
      'query ($storeId: ID!, $orderId: ID!) { orderFulfillmentLocations(storeId: $storeId, orderId: $orderId) { locationId lines { orderLineId } } }',
      { storeId, orderId },
    )) as {
      orderFulfillmentLocations: { locationId: string; lines: { orderLineId: string }[] }[];
    };
    const from = orderFulfillmentLocations[0];
    const shipped = (await requestGraphqlAsPage(
      page,
      `mutation ($storeId: ID!, $orderId: ID!, $input: OrderFulfillmentInput!) {
        createOrderFulfillment(storeId: $storeId, orderId: $orderId, input: $input) {
          status fulfillmentStatus
        }
      }`,
      {
        storeId,
        orderId,
        input: {
          locationId: from?.locationId,
          lines: (from?.lines ?? []).map((line) => ({
            orderLineId: line.orderLineId,
            quantity: 1,
          })),
          carrier: 'Aramex',
          trackingNumber: `AX-${String(index + 1)}`,
        },
      },
    )) as { createOrderFulfillment: { status: string; fulfillmentStatus: string } };
    expect(shipped.createOrderFulfillment.fulfillmentStatus).toBe('fulfilled');
    sold.push({ storeId, number });
  }
  expect(new Set(sold.map((store) => store.storeId)).size).toBe(STORES);
});
