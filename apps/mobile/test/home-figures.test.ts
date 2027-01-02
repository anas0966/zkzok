/**
 * The home's calculations (P6-03).
 */
import { describe, expect, it } from '@jest/globals';
import {
  calculateAverageOrder,
  calculateChange,
  listAttentionItems,
  readGreetingTime,
  readNameInitials,
  calculateBarHeights,
  splitSalesFigures,
  type OrderWork,
  type SalesFigure,
} from '../src/home/home-figures.ts';

/**
 * Builds one currency's sales.
 *
 * @param currency - The currency.
 * @param fields - What differs from nothing sold.
 * @returns The figure.
 */
function figure(currency: string, fields: Partial<SalesFigure> = {}): SalesFigure {
  return {
    currency,
    orders: 0,
    sales: 0,
    previousOrders: 0,
    previousSales: 0,
    series: [0, 0],
    ...fields,
  };
}

describe('the home’s figures', () => {
  it('greets by the part of the day', () => {
    expect(readGreetingTime(new Date(2027, 0, 2, 9))).toBe('morning');
    expect(readGreetingTime(new Date(2027, 0, 2, 12))).toBe('afternoon');
    expect(readGreetingTime(new Date(2027, 0, 2, 18))).toBe('evening');
  });

  it('works out the change and the average, with nothing before shown as no change', () => {
    expect(calculateChange(112, 100)).toBe(12);
    expect(calculateChange(99.8, 100)).toBe(-0.2);
    expect(calculateChange(5, 0)).toBeNull();
    expect(calculateAverageOrder(10_001, 2)).toBe(5001);
    expect(calculateAverageOrder(0, 0)).toBe(0);
  });

  it('keeps the store’s currency first and lists the others that sold', () => {
    const jod = figure('JOD', { orders: 2, sales: 5000 });
    const usd = figure('USD', { orders: 1, sales: 1200 });
    const idle = figure('SAR', { previousOrders: 3 });
    expect(splitSalesFigures([usd, jod, idle], 'JOD', 2)).toEqual({ main: jod, others: [usd] });
    // No sale in the store's currency: zeros for it, the rest listed.
    expect(splitSalesFigures([usd], 'JOD', 3).main).toEqual(figure('JOD', { series: [0, 0, 0] }));
    // No default currency set: the busiest comes first.
    expect(splitSalesFigures([usd, jod], null, 2).main).toBe(usd);
    expect(splitSalesFigures([], null, 1).main.currency).toBe('USD');
  });

  it('scales the chart to its tallest bar', () => {
    expect(calculateBarHeights([0, 50, 100])).toEqual([0, 0.5, 1]);
    expect(calculateBarHeights([0, 0])).toEqual([0, 0]);
  });

  it('lists what waits, leaving out zeros and what the person cannot see', () => {
    const work: OrderWork = {
      storeOrders: { counts: { toConfirm: 0, unpaid: 2, unfulfilled: 8 }, items: [] },
      storeReturns: { counts: { requested: 1 } },
    };
    expect(
      listAttentionItems(work, { count: 3, locationName: 'Amman Central' }).map(
        (item) => item.kind,
      ),
    ).toEqual(['unfulfilled', 'unpaid', 'returns', 'lowStock']);
    expect(listAttentionItems(undefined, { count: 0, locationName: null })).toEqual([]);
    expect(listAttentionItems(work, undefined)).toHaveLength(3);
  });

  it('takes initials from the first two words', () => {
    expect(readNameInitials('Urban Threads Store')).toBe('UT');
    expect(readNameInitials(' رنا ')).toBe('ر');
  });
});
