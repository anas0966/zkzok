/**
 * Transfers of the inventory module (P2-07, screen 88): stock moving from one location to
 * another for a store, or between two stores' shares of one location. Sending takes it from
 * the source and shows it as incoming at the destination; receiving makes it stock there;
 * cancelling returns it. Moving between stores' shares happens at once. Each transfer needs
 * `warehouses: edit` in both stores, so no member moves another store's stock.
 * @module inventory
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, desc, eq, inArray, max, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { findVariantsBySku, listVariantSummaries, type VariantSummary } from '../catalog/index.ts';
import type { StoreAreaReach } from '../permissions/index.ts';
import {
  InventoryError,
  canReachStore,
  parseInventoryInput,
  requireWarehouseReach,
  type InventoryTransfer,
} from './access.ts';
import { TRANSFER_INPUT, type ParsedTransfer, type TransferInput } from './inputs.ts';
import { applyIncomingChange, applyOnHandChange, readStoreStock } from './levels.ts';
import { listStockLocationIds } from './locations.ts';
import { TRANSFER_STATUSES, type TransferStatus } from './rules.ts';
import { inventoryTransferLines, inventoryTransfers } from './schema.ts';

/** A transfer line with the variants it names (the source store's and the destination's). */
export interface TransferLine {
  readonly position: number;
  readonly fromVariantId: string;
  readonly toVariantId: string;
  readonly quantity: number;
  /** The source store's variant, while it exists. */
  readonly variant: VariantSummary | null;
}

/** A transfer with its lines (screen 88 and the transfers list). */
export interface TransferDetails {
  readonly transfer: InventoryTransfer;
  readonly lines: TransferLine[];
  readonly units: number;
}

/** One row of the transfer form: a variant at the source, and what the destination holds. */
export interface TransferStockRow {
  readonly variant: VariantSummary;
  /** The destination store's matching variant (itself within one store; by SKU otherwise). */
  readonly toVariantId: string | null;
  readonly atSource: number;
  readonly atDestination: number;
}

/** The route of a transfer: which stores' stock it moves, where to. */
interface TransferRoute {
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly fromStoreId: string;
  readonly toStoreId: string;
}

/**
 * Refuses a route through a store the person cannot change, or locations the stores do not
 * use.
 *
 * @param tx - The account's transaction.
 * @param reach - The stores the person may change.
 * @param route - The route.
 * @returns Nothing.
 * @throws InventoryError `FORBIDDEN` (a store out of reach), `VALIDATION` (`fromLocationId`
 *   or `toLocationId` not linked to its store, or archived).
 */
async function assertRouteUsable(
  tx: TenantTransaction,
  reach: StoreAreaReach,
  route: TransferRoute,
): Promise<void> {
  if (!canReachStore(reach, route.fromStoreId) || !canReachStore(reach, route.toStoreId)) {
    throw new InventoryError('FORBIDDEN');
  }
  if (
    !(await listStockLocationIds(tx, route.fromStoreId, [route.fromLocationId])).has(
      route.fromLocationId,
    )
  ) {
    throw new InventoryError('VALIDATION', 'fromLocationId');
  }
  if (
    !(await listStockLocationIds(tx, route.toStoreId, [route.toLocationId])).has(route.toLocationId)
  ) {
    throw new InventoryError('VALIDATION', 'toLocationId');
  }
}

/**
 * Finds each source variant's match in the destination store: the same variant within one
 * store, or the destination store's variant with the same SKU.
 *
 * @param client - The database client.
 * @param reach - The person's reach (its context names the account).
 * @param route - The route.
 * @param variants - The source store's variants.
 * @returns The destination variant of each source variant (absent when there is none).
 */
async function matchDestinationVariants(
  client: DatabaseClient,
  reach: StoreAreaReach,
  route: TransferRoute,
  variants: readonly VariantSummary[],
): Promise<Map<string, string>> {
  if (route.fromStoreId === route.toStoreId) {
    return new Map(variants.map((variant) => [variant.id, variant.id]));
  }
  const skus = variants.flatMap((variant) => (variant.sku ? [variant.sku] : []));
  const bySku = await runInTenantContext(
    client,
    { ...reach.context, storeId: route.toStoreId },
    (tx) => findVariantsBySku(tx, skus),
  );
  return new Map(
    variants.flatMap((variant) => {
      const match = variant.sku ? bySku.get(variant.sku) : undefined;
      return match ? [[variant.id, match] as const] : [];
    }),
  );
}

/**
 * Lists what can be moved on a route (screen 88's items): the source store's stock at the
 * source location, with what the destination holds of each.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param route - From and to location, and the stores.
 * @returns The rows, by product.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listTransferStock(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  route: TransferRoute,
): Promise<TransferStockRow[]> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  const parsed = parseInventoryInput(
    z.object({
      fromLocationId: z.uuid(),
      toLocationId: z.uuid(),
      fromStoreId: z.uuid(),
      toStoreId: z.uuid(),
    }),
    route,
  );
  await runInTenantContext(client, reach.context, (tx) => assertRouteUsable(tx, reach, parsed));
  const source = await runInTenantContext(
    client,
    { ...reach.context, storeId: parsed.fromStoreId },
    (tx) =>
      readStoreStock(tx, parsed.fromStoreId, {
        locationIds: [parsed.fromLocationId],
        inStockOnly: true,
      }),
  );
  const matches = await matchDestinationVariants(
    client,
    reach,
    parsed,
    source.map((row) => row.variant),
  );
  const destination = await runInTenantContext(
    client,
    { ...reach.context, storeId: parsed.toStoreId },
    (tx) =>
      readStoreStock(tx, parsed.toStoreId, {
        locationIds: [parsed.toLocationId],
        variantIds: [...matches.values()],
      }),
  );
  return source.map(({ level, variant }) => {
    const toVariantId = matches.get(variant.id) ?? null;
    return {
      variant,
      toVariantId,
      atSource: level.onHand,
      atDestination: destination.find((row) => row.variant.id === toVariantId)?.level.onHand ?? 0,
    };
  });
}

/**
 * Moves a transfer's stock out: from the source's stock to the destination's incoming, or
 * straight into the destination's stock within one location.
 *
 * @param tx - The account's transaction.
 * @param transfer - The transfer (a draft).
 * @param lines - Its lines.
 * @param userId - Who sends it.
 * @returns The new status.
 * @throws InventoryError `INSUFFICIENT_STOCK` on `lines.<n>.quantity`.
 */
async function applyTransferSend(
  tx: TenantTransaction,
  transfer: InventoryTransfer,
  lines: readonly (typeof inventoryTransferLines.$inferSelect)[],
  userId: string,
): Promise<TransferStatus> {
  const sameLocation = transfer.fromLocationId === transfer.toLocationId;
  for (const [index, line] of lines.entries()) {
    const source = {
      accountId: transfer.accountId,
      locationId: transfer.fromLocationId,
      storeId: transfer.fromStoreId,
      variantId: line.fromVariantId,
    };
    const destination = {
      accountId: transfer.accountId,
      locationId: transfer.toLocationId,
      storeId: transfer.toStoreId,
      variantId: line.toVariantId,
    };
    await applyOnHandChange(
      tx,
      source,
      {
        delta: -line.quantity,
        reason: 'transfer_out',
        actorUserId: userId,
        transferId: transfer.id,
      },
      `lines.${String(index)}.quantity`,
    );
    if (sameLocation) {
      await applyOnHandChange(tx, destination, {
        delta: line.quantity,
        reason: 'transfer_in',
        actorUserId: userId,
        transferId: transfer.id,
      });
    } else {
      await applyIncomingChange(tx, destination, line.quantity);
    }
  }
  const status = sameLocation ? 'received' : 'in_transit';
  const now = new Date();
  await tx
    .update(inventoryTransfers)
    .set({ status, sentAt: now, ...(sameLocation ? { receivedAt: now } : {}), updatedAt: now })
    .where(eq(inventoryTransfers.id, transfer.id));
  return status;
}

/**
 * Reads a transfer and locks it for this transaction, so two changes cannot both apply.
 *
 * @param tx - The account's transaction.
 * @param reach - The stores the person may change (both of the transfer's must be in it).
 * @param transferId - The transfer.
 * @returns The transfer and its lines.
 * @throws InventoryError `NOT_FOUND` (not there, or a store out of reach).
 */
async function readLockedTransfer(
  tx: TenantTransaction,
  reach: StoreAreaReach,
  transferId: string,
): Promise<{
  transfer: InventoryTransfer;
  lines: (typeof inventoryTransferLines.$inferSelect)[];
}> {
  const [transfer] = z.uuid().safeParse(transferId).success
    ? await tx
        .select()
        .from(inventoryTransfers)
        .where(eq(inventoryTransfers.id, transferId))
        .for('update')
    : [];
  if (
    !transfer ||
    !canReachStore(reach, transfer.fromStoreId) ||
    !canReachStore(reach, transfer.toStoreId)
  ) {
    throw new InventoryError('NOT_FOUND');
  }
  const lines = await tx
    .select()
    .from(inventoryTransferLines)
    .where(eq(inventoryTransferLines.transferId, transferId))
    .orderBy(asc(inventoryTransferLines.position));
  return { transfer, lines };
}

/**
 * Reads transfers with their lines, naming each line's variant from the source store.
 *
 * @param client - The database client.
 * @param reach - The person's reach.
 * @param transfers - The transfers.
 * @returns Their details, in the given order.
 */
async function readTransferDetails(
  client: DatabaseClient,
  reach: StoreAreaReach,
  transfers: readonly InventoryTransfer[],
): Promise<TransferDetails[]> {
  if (transfers.length === 0) return [];
  const lines = await runInTenantContext(client, reach.context, (tx) =>
    tx
      .select()
      .from(inventoryTransferLines)
      .where(
        inArray(
          inventoryTransferLines.transferId,
          transfers.map((transfer) => transfer.id),
        ),
      )
      .orderBy(asc(inventoryTransferLines.position)),
  );
  const variants = new Map<string, VariantSummary>();
  for (const storeId of new Set(transfers.map((transfer) => transfer.fromStoreId))) {
    const ids = lines
      .filter(
        (line) =>
          transfers.find((transfer) => transfer.id === line.transferId)?.fromStoreId === storeId,
      )
      .map((line) => line.fromVariantId);
    const found = await runInTenantContext(client, { ...reach.context, storeId }, (tx) =>
      listVariantSummaries(tx, ids),
    );
    for (const variant of found) variants.set(variant.id, variant);
  }
  return transfers.map((transfer) => {
    const own = lines
      .filter((line) => line.transferId === transfer.id)
      .map((line) => ({
        position: line.position,
        fromVariantId: line.fromVariantId,
        toVariantId: line.toVariantId,
        quantity: line.quantity,
        variant: variants.get(line.fromVariantId) ?? null,
      }));
    return { transfer, lines: own, units: own.reduce((total, line) => total + line.quantity, 0) };
  });
}

/**
 * Creates a transfer as a draft, or creates and sends it at once (screen 88's "Create
 * transfer"). Each line names the source store's variant; within one store the same variant
 * arrives, between stores the destination's variant with the same SKU.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param input - Route, reason, shipping and lines.
 * @param send - Send it now (otherwise a draft).
 * @returns The transfer.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (`lines.<n>.variantId` without
 *   a match), `INSUFFICIENT_STOCK` (`lines.<n>.quantity`).
 * @see sendTransfer - sending a draft later.
 */
export async function createTransfer(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  input: TransferInput,
  send: boolean,
): Promise<TransferDetails> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  const parsed: ParsedTransfer = parseInventoryInput(TRANSFER_INPUT, input);
  await runInTenantContext(client, reach.context, (tx) => assertRouteUsable(tx, reach, parsed));
  const sourceVariants = await runInTenantContext(
    client,
    { ...reach.context, storeId: parsed.fromStoreId },
    (tx) =>
      listVariantSummaries(
        tx,
        parsed.lines.map((line) => line.variantId),
      ),
  );
  const matches = await matchDestinationVariants(client, reach, parsed, sourceVariants);
  const unmatched = parsed.lines.findIndex((line) => !matches.has(line.variantId));
  if (unmatched >= 0)
    throw new InventoryError('VALIDATION', `lines.${String(unmatched)}.variantId`);
  const transfer = await runInTenantContext(client, reach.context, async (tx) => {
    // Numbers count per account; the lock keeps two transfers from taking the same one.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`transfers:${accountId}`}))`);
    const [last] = await tx
      .select({ number: max(inventoryTransfers.number) })
      .from(inventoryTransfers)
      .where(eq(inventoryTransfers.accountId, accountId));
    const { lines, ...fields } = parsed;
    const [created] = await tx
      .insert(inventoryTransfers)
      .values({ ...fields, accountId, number: (last?.number ?? 1000) + 1, createdBy: userId })
      .returning();
    if (!created) throw new Error('Transfer was not created.');
    const rows = await tx
      .insert(inventoryTransferLines)
      .values(
        lines.map((line, position) => ({
          accountId,
          transferId: created.id,
          position,
          fromVariantId: line.variantId,
          toVariantId: matches.get(line.variantId) ?? line.variantId,
          quantity: line.quantity,
        })),
      )
      .returning();
    if (send) await applyTransferSend(tx, created, rows, userId);
    const [saved] = await tx
      .select()
      .from(inventoryTransfers)
      .where(eq(inventoryTransfers.id, created.id));
    return saved ?? created;
  });
  const [details] = await readTransferDetails(client, reach, [transfer]);
  if (!details) throw new Error('Transfer was not read.');
  return details;
}

/**
 * Changes a transfer's state in one transaction after checking where it is.
 *
 * @param client - The database client.
 * @param userId - Who changes it (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param transferId - The transfer.
 * @param allowed - The states it may be in.
 * @param change - What to do with it.
 * @returns The transfer.
 * @throws InventoryError `NOT_FOUND`, `INVALID_STATE`, or what the change throws.
 */
async function applyTransferChange(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  transferId: string,
  allowed: readonly TransferStatus[],
  change: (
    tx: TenantTransaction,
    locked: Awaited<ReturnType<typeof readLockedTransfer>>,
  ) => Promise<void>,
): Promise<TransferDetails> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'edit');
  const transfer = await runInTenantContext(client, reach.context, async (tx) => {
    const locked = await readLockedTransfer(tx, reach, transferId);
    if (!allowed.includes(locked.transfer.status))
      throw new InventoryError('INVALID_STATE', 'status');
    await change(tx, locked);
    const [saved] = await tx
      .select()
      .from(inventoryTransfers)
      .where(eq(inventoryTransfers.id, transferId));
    return saved ?? locked.transfer;
  });
  const [details] = await readTransferDetails(client, reach, [transfer]);
  if (!details) throw new Error('Transfer was not read.');
  return details;
}

/**
 * Sends a draft transfer.
 *
 * @param client - The database client.
 * @param userId - Who sends it (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param transferId - The transfer.
 * @returns The transfer (in transit, or received within one location).
 * @throws InventoryError `NOT_FOUND`, `INVALID_STATE` (not a draft), `INSUFFICIENT_STOCK`.
 */
export async function sendTransfer(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  transferId: string,
): Promise<TransferDetails> {
  return applyTransferChange(
    client,
    userId,
    accountId,
    transferId,
    ['draft'],
    async (tx, locked) => {
      await applyTransferSend(tx, locked.transfer, locked.lines, userId);
    },
  );
}

/**
 * Receives a transfer in transit: its stock arrives at the destination.
 *
 * @param client - The database client.
 * @param userId - Who receives it (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param transferId - The transfer.
 * @returns The transfer, received.
 * @throws InventoryError `NOT_FOUND`, `INVALID_STATE` (not in transit).
 */
export async function markTransferReceived(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  transferId: string,
): Promise<TransferDetails> {
  return applyTransferChange(
    client,
    userId,
    accountId,
    transferId,
    ['in_transit'],
    async (tx, { transfer, lines }) => {
      for (const line of lines) {
        const destination = {
          accountId,
          locationId: transfer.toLocationId,
          storeId: transfer.toStoreId,
          variantId: line.toVariantId,
        };
        await applyIncomingChange(tx, destination, -line.quantity);
        await applyOnHandChange(tx, destination, {
          delta: line.quantity,
          reason: 'transfer_in',
          actorUserId: userId,
          transferId: transfer.id,
        });
      }
      const now = new Date();
      await tx
        .update(inventoryTransfers)
        .set({ status: 'received', receivedAt: now, updatedAt: now })
        .where(eq(inventoryTransfers.id, transfer.id));
    },
  );
}

/**
 * Cancels a draft, or a transfer in transit (its stock goes back to the source).
 *
 * @param client - The database client.
 * @param userId - Who cancels it (needs warehouses: edit in both stores).
 * @param accountId - The account.
 * @param transferId - The transfer.
 * @returns The transfer, cancelled.
 * @throws InventoryError `NOT_FOUND`, `INVALID_STATE` (received or cancelled already).
 */
export async function cancelTransfer(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  transferId: string,
): Promise<TransferDetails> {
  return applyTransferChange(
    client,
    userId,
    accountId,
    transferId,
    ['draft', 'in_transit'],
    async (tx, { transfer, lines }) => {
      if (transfer.status === 'in_transit') {
        for (const line of lines) {
          await applyIncomingChange(
            tx,
            {
              accountId,
              locationId: transfer.toLocationId,
              storeId: transfer.toStoreId,
              variantId: line.toVariantId,
            },
            -line.quantity,
          );
          await applyOnHandChange(
            tx,
            {
              accountId,
              locationId: transfer.fromLocationId,
              storeId: transfer.fromStoreId,
              variantId: line.fromVariantId,
            },
            {
              delta: line.quantity,
              reason: 'transfer_cancelled',
              actorUserId: userId,
              transferId: transfer.id,
            },
          );
        }
      }
      const now = new Date();
      await tx
        .update(inventoryTransfers)
        .set({ status: 'cancelled', cancelledAt: now, updatedAt: now })
        .where(eq(inventoryTransfers.id, transfer.id));
    },
  );
}

/**
 * Lists the account's transfers, newest first, that move stock of stores in the person's
 * reach.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: view).
 * @param accountId - The account.
 * @param status - Only transfers in this state, if given.
 * @returns Up to 100 transfers with their lines.
 * @throws InventoryError `NOT_FOUND`, `VALIDATION`.
 */
export async function listTransfers(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  status?: TransferStatus,
): Promise<TransferDetails[]> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'view');
  const state = parseInventoryInput(z.enum(TRANSFER_STATUSES).optional(), status);
  const transfers = await runInTenantContext(client, reach.context, (tx) =>
    tx
      .select()
      .from(inventoryTransfers)
      .where(
        and(
          state ? eq(inventoryTransfers.status, state) : undefined,
          reach.all
            ? undefined
            : and(
                inArray(inventoryTransfers.fromStoreId, [...reach.storeIds]),
                inArray(inventoryTransfers.toStoreId, [...reach.storeIds]),
              ),
        ),
      )
      .orderBy(desc(inventoryTransfers.createdAt), desc(inventoryTransfers.id))
      .limit(100),
  );
  return readTransferDetails(client, reach, transfers);
}

/**
 * Reads one transfer with its lines.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: view in both stores).
 * @param accountId - The account.
 * @param transferId - The transfer.
 * @returns The transfer.
 * @throws InventoryError `NOT_FOUND`.
 */
export async function findTransfer(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  transferId: string,
): Promise<TransferDetails> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'view');
  const [transfer] = z.uuid().safeParse(transferId).success
    ? await runInTenantContext(client, reach.context, (tx) =>
        tx
          .select()
          .from(inventoryTransfers)
          .where(
            and(
              eq(inventoryTransfers.id, transferId),
              reach.all
                ? undefined
                : or(
                    and(
                      inArray(inventoryTransfers.fromStoreId, [...reach.storeIds]),
                      inArray(inventoryTransfers.toStoreId, [...reach.storeIds]),
                    ),
                  ),
            ),
          ),
      )
    : [];
  if (!transfer) throw new InventoryError('NOT_FOUND');
  const [details] = await readTransferDetails(client, reach, [transfer]);
  if (!details) throw new InventoryError('NOT_FOUND');
  return details;
}
