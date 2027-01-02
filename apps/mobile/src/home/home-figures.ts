/**
 * What the store's home shows (screen 213, P6-03), worked out from the server's answers: the
 * greeting, the figures in the store's currency, their change, the chart's bars, and the things
 * that need the merchant. Pure, so the tests read it without a screen.
 * @module mobile
 */
import { parseGraphql, type ResultOf } from '@zkzok/graphql';

/** The store's sales for a period, per currency, with the chart. */
export const STORE_SALES = parseGraphql(`
  query MobileStoreSales($storeId: ID!, $period: SalesPeriod!, $timeZone: String!) {
    storeSales(storeId: $storeId, period: $period, timeZone: $timeZone) {
      currency orders sales previousOrders previousSales series
    }
  }
`);

/** The orders that wait for the merchant, the latest three, and the returns waiting. */
export const STORE_ORDER_WORK = parseGraphql(`
  query MobileStoreOrderWork($storeId: ID!) {
    storeOrders(storeId: $storeId, input: { pageSize: 3 }) {
      counts { toConfirm unpaid unfulfilled }
      items { id number customerName total currency paymentStatus fulfillmentStatus createdAt }
    }
    storeReturns(storeId: $storeId, status: requested) { counts { requested } }
  }
`);

/** The store's low stock. */
export const STORE_LOW_STOCK = parseGraphql(`
  query MobileStoreLowStock($storeId: ID!) {
    storeLowStock(storeId: $storeId) { count locationName }
  }
`);

/** A period the home offers. */
export type HomePeriod = 'today' | 'week' | 'month';
/** The periods, in the order of the switch. */
export const HOME_PERIODS: readonly HomePeriod[] = ['today', 'week', 'month'];

/** One currency's sales. */
export type SalesFigure = ResultOf<typeof STORE_SALES>['storeSales'][number];
/** The orders' part of the home. */
export type OrderWork = ResultOf<typeof STORE_ORDER_WORK>;
/** One of the latest orders. */
export type RecentOrder = OrderWork['storeOrders']['items'][number];
/** The low stock. */
export type LowStock = ResultOf<typeof STORE_LOW_STOCK>['storeLowStock'];

/** The part of the day the greeting names. */
export type GreetingTime = 'morning' | 'afternoon' | 'evening';

/**
 * Picks the greeting by the phone's hour: morning until noon, afternoon until six, then evening.
 *
 * @param now - The phone's time.
 * @returns The part of the day.
 */
export function readGreetingTime(now: Date): GreetingTime {
  const hour = now.getHours();
  if (hour < 12) return 'morning';
  return hour < 18 ? 'afternoon' : 'evening';
}

/**
 * Works out the change from the period before, in whole percent.
 *
 * @param current - This period's value.
 * @param previous - The period before's.
 * @returns The change, or `null` when there was nothing before to compare with.
 */
export function calculateChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * Works out the average order, in minor units.
 *
 * @param sales - Net sales.
 * @param orders - How many orders.
 * @returns The average, rounded, or 0 without orders.
 */
export function calculateAverageOrder(sales: number, orders: number): number {
  return orders === 0 ? 0 : Math.round(sales / orders);
}

/**
 * Splits the sales into the store's currency, shown in the cards and the chart, and the other
 * currencies, listed under them (no exchange rates exist to add them up).
 *
 * @param figures - The sales per currency.
 * @param currency - The store's default currency, if set.
 * @param bars - How many bars the period's chart has, for a store with no sales yet.
 * @returns The main figure (zeros when none) and the others with sales.
 */
export function splitSalesFigures(
  figures: readonly SalesFigure[],
  currency: string | null,
  bars: number,
): { readonly main: SalesFigure; readonly others: readonly SalesFigure[] } {
  const main =
    figures.find((figure) => figure.currency === currency) ??
    (currency === null ? figures[0] : undefined);
  const others = figures.filter((figure) => figure !== main && figure.orders > 0);
  return {
    main: main ?? {
      currency: currency ?? 'USD',
      orders: 0,
      sales: 0,
      previousOrders: 0,
      previousSales: 0,
      series: Array.from({ length: bars }, () => 0),
    },
    others,
  };
}

/**
 * Scales the chart's bars to the tallest one.
 *
 * @param series - The sales per bar.
 * @returns Each bar's height from 0 to 1 (all 0 when nothing sold).
 */
export function calculateBarHeights(series: readonly number[]): readonly number[] {
  const tallest = Math.max(0, ...series);
  return series.map((value) => (tallest === 0 ? 0 : Math.max(0, value) / tallest));
}

/** Something that waits for the merchant. */
export type AttentionItem =
  | { readonly kind: 'toConfirm' | 'unfulfilled' | 'unpaid' | 'returns'; readonly count: number }
  | { readonly kind: 'lowStock'; readonly count: number; readonly location: string | null };

/**
 * Lists what waits for the merchant, the most pressing first, leaving out what is at zero or
 * what the person may not see (`undefined`).
 *
 * @param orders - The orders' counts and returns, when the person sees orders.
 * @param stock - The low stock, when the person sees products.
 * @returns The items.
 */
export function listAttentionItems(
  orders: OrderWork | undefined,
  stock: LowStock | undefined,
): readonly AttentionItem[] {
  const items: AttentionItem[] = [];
  if (orders) {
    const { counts } = orders.storeOrders;
    items.push(
      { kind: 'toConfirm', count: counts.toConfirm },
      { kind: 'unfulfilled', count: counts.unfulfilled },
      { kind: 'unpaid', count: counts.unpaid },
      { kind: 'returns', count: orders.storeReturns.counts.requested },
    );
  }
  if (stock) items.push({ kind: 'lowStock', count: stock.count, location: stock.locationName });
  return items.filter((item) => item.count > 0);
}

/**
 * Takes a name's initials for a badge (a store, a person): the first letters of its first two
 * words.
 *
 * @param name - The name.
 * @returns One or two letters, upper case.
 */
export function readNameInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

/**
 * Finds the phone's time zone, for "today".
 *
 * @returns An IANA time zone, UTC when the phone does not say.
 */
export function readPhoneTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
