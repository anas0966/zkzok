/**
 * The store's returns for the admin (P4-07c; screens 59–60): a page of returns in one status
 * with each status's count, and one return read with its order. Orders: view.
 * @module orders
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { collectStoreOrder, requireOrdersAccess, type StoreOrder } from './admin.ts';
import { OrderError } from './errors.ts';
import { RETURN_STATUSES, type ReturnStatus } from './rules.ts';
import { orderLines, orderReturnLines, orderReturns, orders } from './schema.ts';

const RETURN_LIST_QUERY = z.object({
  status: z.enum(RETURN_STATUSES).default('requested'),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export type ReturnListQuery = z.input<typeof RETURN_LIST_QUERY>;

/** A return in the list (screen 59). */
export interface ReturnListItem {
  readonly id: string;
  readonly number: number;
  readonly status: ReturnStatus;
  readonly reason: string;
  readonly createdAt: Date;
  readonly orderId: string;
  readonly orderNumber: number;
  readonly customerName: string;
  /** Its items: product titles and units. */
  readonly items: readonly { readonly title: string; readonly quantity: number }[];
}

/** A page of the store's returns in one status, and how many each status holds. */
export interface ReturnListPage {
  readonly items: readonly ReturnListItem[];
  readonly counts: Readonly<Record<ReturnStatus, number>>;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Lists the store's returns in one status, newest first, with each status's count.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs orders: view).
 * @param storeId - The store.
 * @param query - The status and the page.
 * @returns The page.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` naming the field.
 */
export async function listStoreReturns(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: ReturnListQuery = {},
): Promise<ReturnListPage> {
  const parsed = RETURN_LIST_QUERY.safeParse(query);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'query'));
  }
  const { status, page, pageSize } = parsed.data;
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, async (tx) => {
    const rows = await tx
      .select({
        sentBack: orderReturns,
        orderNumber: orders.number,
        address: orders.shippingAddress,
      })
      .from(orderReturns)
      .innerJoin(orders, eq(orders.id, orderReturns.orderId))
      .where(and(eq(orderReturns.storeId, storeId), eq(orderReturns.status, status)))
      .orderBy(desc(orderReturns.createdAt), desc(orderReturns.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const lines =
      rows.length === 0
        ? []
        : await tx
            .select({
              returnId: orderReturnLines.returnId,
              title: orderLines.productTitle,
              quantity: orderReturnLines.quantity,
            })
            .from(orderReturnLines)
            .innerJoin(orderLines, eq(orderLines.id, orderReturnLines.orderLineId))
            .where(
              inArray(
                orderReturnLines.returnId,
                rows.map((row) => row.sentBack.id),
              ),
            );
    const tally = await tx
      .select({ status: orderReturns.status, total: count() })
      .from(orderReturns)
      .where(eq(orderReturns.storeId, storeId))
      .groupBy(orderReturns.status);
    const counts = Object.fromEntries(
      RETURN_STATUSES.map((each) => [each, tally.find((row) => row.status === each)?.total ?? 0]),
    ) as Record<ReturnStatus, number>;
    return {
      items: rows.map(({ sentBack, orderNumber, address }) => ({
        id: sentBack.id,
        number: sentBack.number,
        status: sentBack.status,
        reason: sentBack.reason,
        createdAt: sentBack.createdAt,
        orderId: sentBack.orderId,
        orderNumber,
        customerName: `${address.firstName} ${address.lastName}`.trim(),
        items: lines
          .filter((line) => line.returnId === sentBack.id)
          .map((line) => ({ title: line.title, quantity: line.quantity })),
      })),
      counts,
      page,
      pageSize,
    };
  });
}

/**
 * Reads one of the store's returns with its whole order (screen 60).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs orders: view).
 * @param storeId - The store.
 * @param returnId - The return.
 * @returns The return's id and its order (the return among the order's).
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findStoreReturn(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  returnId: string,
): Promise<{ readonly returnId: string; readonly order: StoreOrder }> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  if (!z.uuid().safeParse(returnId).success) throw new OrderError('NOT_FOUND');
  return runInTenantContext(client, context, async (tx) => {
    const [found] = await tx
      .select({ orderId: orderReturns.orderId })
      .from(orderReturns)
      .where(eq(orderReturns.id, returnId));
    if (!found) throw new OrderError('NOT_FOUND');
    return { returnId, order: await collectStoreOrder(tx, found.orderId) };
  });
}
