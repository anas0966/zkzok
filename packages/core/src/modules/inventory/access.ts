/**
 * Access and inputs shared by the inventory services (P2-07): the module's error, its row
 * types, and the checks that decide which stores' stock a person may see or change.
 * @module inventory
 */
import type { DatabaseClient } from '@zkzok/db';
import type { z } from 'zod';
import { ServiceError, parseServiceInput } from '../../errors.ts';
import {
  resolveStoreAreaReach,
  resolveStoreAreaScope,
  type StoreAreaReach,
  type StoreAreaScope,
} from '../permissions/index.ts';
import type {
  inventoryLevels,
  inventoryMovements,
  inventoryTransfers,
  locations,
  locationStores,
  storeInventorySettings,
} from './schema.ts';

/** Why an inventory request was refused; GraphQL passes `code` and `field` to the admin. */
export type InventoryErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'INSUFFICIENT_STOCK'
  | 'INVALID_STATE'
  | 'PLAN_LIMIT';

/** A refused inventory request. */
export class InventoryError extends ServiceError<InventoryErrorCode> {}

export type Location = typeof locations.$inferSelect;
export type LocationStore = typeof locationStores.$inferSelect;
export type InventoryLevel = typeof inventoryLevels.$inferSelect;
export type InventoryMovement = typeof inventoryMovements.$inferSelect;
export type InventoryTransfer = typeof inventoryTransfers.$inferSelect;
export type StoreInventorySettings = typeof storeInventorySettings.$inferSelect;

/**
 * Validates input, naming the field at fault.
 *
 * @param schema - The expected shape.
 * @param input - What the client sent.
 * @returns The parsed value.
 * @throws InventoryError `VALIDATION`.
 */
export function parseInventoryInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  return parseServiceInput(schema, input, (field) => new InventoryError('VALIDATION', field));
}

/**
 * Checks the person reaches shared warehouses in an account, and in which stores.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param accountId - The account.
 * @param required - View to read, edit to change.
 * @returns The stores in reach.
 * @throws InventoryError `NOT_FOUND` (not a member, or no store in reach at all; the
 *   account then reads as missing).
 * @see canReachStore - one store in that reach.
 */
export async function requireWarehouseReach(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  required: 'view' | 'edit',
): Promise<StoreAreaReach> {
  const reach = await resolveStoreAreaReach(client, userId, accountId, 'warehouses', required);
  if (!reach) throw new InventoryError('NOT_FOUND');
  return reach;
}

/**
 * Tells whether a store is within a person's reach.
 *
 * @param reach - Their reach.
 * @param storeId - The store.
 * @returns True for an owner, or a store their role covers.
 */
export function canReachStore(reach: StoreAreaReach, storeId: string): boolean {
  return reach.all || reach.storeIds.has(storeId);
}

/**
 * Checks the person may work in one area of a store, for its inventory.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param area - `settings` for its locations (screen 44), `products` for its quantities.
 * @param required - View to read, edit to change.
 * @returns The store's scope.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function requireStoreInventoryAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  area: 'settings' | 'products',
  required: 'view' | 'edit',
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, area, required);
  if (typeof scope === 'string') throw new InventoryError(scope);
  return scope;
}
