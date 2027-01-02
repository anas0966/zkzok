/**
 * The store's sales for a period, for the phone's home (screen 213, P6-03): per currency, the
 * orders that were not cancelled and their net (total less refunds), beside the same-length
 * period before. No exchange rates exist, so currencies stay apart.
 * @module orders
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, desc, gte, lt, ne, sql, type SQL } from 'drizzle-orm';
import { requireOrdersAccess } from './admin.ts';
import { OrderError } from './errors.ts';
import { orders } from './schema.ts';

/** The periods the home offers: today, the last 7 days, the last 30 days. */
export const SALES_PERIODS = ['today', 'week', 'month'] as const;
/** One period. */
export type SalesPeriod = (typeof SALES_PERIODS)[number];

/** A span of time, the start included and the end not. */
export interface SalesWindow {
  readonly since: Date;
  readonly until: Date;
}

/** A day in milliseconds. */
const DAY_MS = 86_400_000;
/** Days in the rolling periods. */
const PERIOD_DAYS: Readonly<Record<Exclude<SalesPeriod, 'today'>, number>> = { week: 7, month: 30 };

/**
 * Finds the last midnight in a time zone.
 *
 * @param now - The current time.
 * @param timeZone - An IANA time zone, e.g. `Asia/Amman`.
 * @returns The day's start.
 * @throws OrderError `VALIDATION` for an unknown time zone.
 */
function findStartOfDay(now: Date, timeZone: string): Date {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(now);
  } catch {
    throw new OrderError('VALIDATION', 'timeZone');
  }
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const elapsed = ((read('hour') * 60 + read('minute')) * 60 + read('second')) * 1000;
  return new Date(now.getTime() - elapsed - now.getMilliseconds());
}

/**
 * Builds a period's window and the same-length window before it: today since midnight in the
 * merchant's time zone (yesterday up to the same hour before it), or the last 7 or 30 days.
 *
 * @param period - The period.
 * @param timeZone - The merchant's time zone (their phone's).
 * @param now - The current time.
 * @returns The current and previous windows.
 * @throws OrderError `VALIDATION` for an unknown time zone.
 */
export function buildSalesWindows(
  period: SalesPeriod,
  timeZone: string,
  now: Date,
): { readonly current: SalesWindow; readonly previous: SalesWindow } {
  const start =
    period === 'today'
      ? findStartOfDay(now, timeZone)
      : new Date(now.getTime() - PERIOD_DAYS[period] * DAY_MS);
  const length = now.getTime() - start.getTime();
  const span = period === 'today' ? DAY_MS : length;
  return {
    current: { since: start, until: now },
    previous: {
      since: new Date(start.getTime() - span),
      until: new Date(start.getTime() - span + length),
    },
  };
}

/**
 * The SQL condition of an order placed within a window.
 *
 * @param window - The window.
 * @returns The condition, its times passed as text (raw SQL does not take a Date).
 */
function buildWindowCondition(window: SalesWindow): SQL {
  return sql`${orders.createdAt} >= ${window.since.toISOString()}::timestamptz and ${orders.createdAt} < ${window.until.toISOString()}::timestamptz`;
}

/** One currency's sales in a period and the period before. */
export interface StoreSalesFigure {
  readonly currency: string;
  readonly orders: number;
  /** Net sales: totals less refunds, in the currency's minor unit. */
  readonly sales: number;
  readonly previousOrders: number;
  readonly previousSales: number;
  /** Net sales in each bar of the period's chart, oldest first (see `SALES_BARS`). */
  readonly series: number[];
}

/** The chart's bars: an hour each for today, a day each for 7 and 30 days. */
export const SALES_BARS: Readonly<Record<SalesPeriod, { count: number; seconds: number }>> = {
  today: { count: 24, seconds: 3600 },
  week: { count: 7, seconds: 86_400 },
  month: { count: 30, seconds: 86_400 },
};

/**
 * Reads the store's sales for a period, per currency, the busiest first (orders: view).
 * Cancelled orders do not count; a refund comes off its order's period.
 *
 * @param client - The database client.
 * @param userId - Who asks.
 * @param storeId - The store.
 * @param period - Today, 7 or 30 days.
 * @param timeZone - The merchant's time zone, for "today".
 * @param now - The current time.
 * @returns One figure per currency with orders in either window, with its chart.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (time zone).
 * @see buildSalesWindows - the windows.
 */
export async function readStoreSales(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  period: SalesPeriod,
  timeZone: string,
  now: Date = new Date(),
): Promise<StoreSalesFigure[]> {
  const { current, previous } = buildSalesWindows(period, timeZone, now);
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  const inCurrent = buildWindowCondition(current);
  const inPrevious = buildWindowCondition(previous);
  const net = sql`${orders.total} - ${orders.refunded}`;
  return runInTenantContext(client, context, async (tx) => {
    const totals = await tx
      .select({
        currency: orders.currency,
        orders: sql<number>`count(*) filter (where ${inCurrent})`.mapWith(Number),
        sales: sql<number>`coalesce(sum(${net}) filter (where ${inCurrent}), 0)`.mapWith(Number),
        previousOrders: sql<number>`count(*) filter (where ${inPrevious})`.mapWith(Number),
        previousSales: sql<number>`coalesce(sum(${net}) filter (where ${inPrevious}), 0)`.mapWith(
          Number,
        ),
      })
      .from(orders)
      .where(
        and(
          ne(orders.status, 'cancelled'),
          gte(orders.createdAt, previous.since),
          lt(orders.createdAt, current.until),
        ),
      )
      .groupBy(orders.currency)
      .orderBy(desc(sql`count(*) filter (where ${inCurrent})`), orders.currency);
    const bars = SALES_BARS[period];
    const barIndex =
      sql<number>`floor(extract(epoch from ${orders.createdAt} - ${current.since.toISOString()}::timestamptz) / ${bars.seconds})`.mapWith(
        Number,
      );
    const rows = await tx
      .select({
        currency: orders.currency,
        barIndex,
        sales: sql<number>`sum(${net})`.mapWith(Number),
      })
      .from(orders)
      .where(and(ne(orders.status, 'cancelled'), inCurrent))
      // By position: the bar's expression carries parameters, so it cannot be repeated.
      .groupBy(orders.currency, sql`2`);
    return totals.map((figure) => {
      const series = Array.from({ length: bars.count }, () => 0);
      for (const row of rows) {
        if (row.currency === figure.currency && row.barIndex >= 0 && row.barIndex < bars.count) {
          series[row.barIndex] = row.sales;
        }
      }
      return { ...figure, series };
    });
  });
}
