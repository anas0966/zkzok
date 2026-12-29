/**
 * The command palette's search (Figma 82, P5-11): one request for the store's products (from
 * the search engine), orders and customers, each asked only when the person may see that
 * area; the API applies its permissions and the contact limit as on the list screens.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

/** How many of each the palette shows. */
export const PALETTE_RESULTS = 5;

const PALETTE_SEARCH = parseGraphql(`
  query PaletteSearch(
    $storeId: ID!
    $search: String!
    $size: Int!
    $products: Boolean!
    $orders: Boolean!
    $customers: Boolean!
  ) {
    products(storeId: $storeId, query: { search: $search, pageSize: $size })
      @include(if: $products) {
      items { id title sku vendor }
    }
    storeOrders(storeId: $storeId, input: { search: $search, pageSize: $size })
      @include(if: $orders) {
      items { id number customerName }
    }
    storeCustomers(storeId: $storeId, search: $search) @include(if: $customers) {
      items { id firstName lastName email phone }
    }
  }
`);

/** What one search found, by kind (an area the person may not see is empty). */
export interface PaletteResults {
  readonly products: NonNullable<ResultOf<typeof PALETTE_SEARCH>['products']>['items'];
  readonly orders: NonNullable<ResultOf<typeof PALETTE_SEARCH>['storeOrders']>['items'];
  readonly customers: NonNullable<ResultOf<typeof PALETTE_SEARCH>['storeCustomers']>['items'];
}

/** The areas the palette searches. */
export interface PaletteAreas {
  readonly products: boolean;
  readonly orders: boolean;
  readonly customers: boolean;
}

/**
 * Searches the store's products, orders and customers in one request.
 *
 * @param storeId - The store.
 * @param search - The typed text.
 * @param areas - The areas the person may see.
 * @returns Up to five of each.
 */
export async function requestPaletteResults(
  storeId: string,
  search: string,
  areas: PaletteAreas,
): Promise<PaletteResults> {
  const found = await requestGraphql(PALETTE_SEARCH, {
    storeId,
    search,
    size: PALETTE_RESULTS,
    ...areas,
  });
  return {
    products: found.products?.items ?? [],
    orders: found.storeOrders?.items ?? [],
    customers: (found.storeCustomers?.items ?? []).slice(0, PALETTE_RESULTS),
  };
}
