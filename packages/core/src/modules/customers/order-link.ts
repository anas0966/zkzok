/**
 * Orders and their customers (P4-08): an order joins the customer of its phone, or a new one,
 * in the order's own transaction (the owner's decision: the phone first, no merging by email);
 * its address is kept on the customer when new; and the orders module keeps each customer's
 * totals through `applyCustomerOrderTotals`, so neither module reads the other's tables.
 * @module customers
 */
import type { TenantTransaction } from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import { MAX_CUSTOMER_ADDRESSES, isSameCustomerAddress, type CustomerAddress } from './rules.ts';
import { customerAddresses, customers } from './schema.ts';

/** What an order tells about its customer. */
export interface OrderCustomerContact {
  /** E.164. */
  readonly phone: string;
  readonly email: string | null;
  readonly firstName: string;
  readonly lastName: string;
  readonly marketingConsent: boolean;
  readonly locale: 'ar' | 'en';
  readonly address: CustomerAddress;
}

/**
 * Finds the customer of an order's phone, or creates one: the latest name, the email when given,
 * consent to marketing once given kept; the address added when the customer has no such address
 * (the first becomes the default). Two orders from a new phone at once make one customer.
 *
 * @param tx - The order's transaction.
 * @param storeId - The store.
 * @param contact - The order's contact and address.
 * @returns The customer's id.
 */
export async function findOrCreateOrderCustomer(
  tx: TenantTransaction,
  storeId: string,
  contact: OrderCustomerContact,
): Promise<string> {
  const [customer] = await tx
    .insert(customers)
    .values({
      storeId,
      phone: contact.phone,
      email: contact.email,
      firstName: contact.firstName,
      lastName: contact.lastName,
      marketingConsent: contact.marketingConsent,
      locale: contact.locale,
    })
    .onConflictDoUpdate({
      target: [customers.storeId, customers.phone],
      set: {
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: sql`coalesce(excluded.email, ${customers.email})`,
        marketingConsent: sql`${customers.marketingConsent} or excluded.marketing_consent`,
        locale: contact.locale,
        updatedAt: new Date(),
      },
    })
    .returning({ id: customers.id });
  if (!customer) throw new Error('The order’s customer was not saved.');
  const kept = await tx
    .select({ address: customerAddresses.address })
    .from(customerAddresses)
    .where(eq(customerAddresses.customerId, customer.id));
  const known = kept.some((row) => isSameCustomerAddress(row.address, contact.address));
  if (!known && kept.length < MAX_CUSTOMER_ADDRESSES) {
    await tx.insert(customerAddresses).values({
      customerId: customer.id,
      storeId,
      address: contact.address,
      isDefault: kept.length === 0,
    });
  }
  return customer.id;
}

/**
 * Changes a customer's order totals: an order placed (+1 and its total), cancelled (−1 and its
 * total), or a refund (its amount off what was spent).
 *
 * @param tx - The order's transaction.
 * @param customerId - The customer.
 * @param change - The change.
 * @param change.orders - The orders to add (negative to take off).
 * @param change.spent - The amount to add (negative to take off).
 * @param change.orderedAt - When an order was placed, for the last order's date.
 * @returns Resolves once changed.
 */
export async function applyCustomerOrderTotals(
  tx: TenantTransaction,
  customerId: string,
  change: { readonly orders: number; readonly spent: number; readonly orderedAt?: Date },
): Promise<void> {
  await tx
    .update(customers)
    .set({
      ordersCount: sql`greatest(${customers.ordersCount} + ${change.orders}, 0)`,
      totalSpent: sql`${customers.totalSpent} + ${change.spent}`,
      ...(change.orderedAt
        ? {
            lastOrderAt: sql`greatest(${customers.lastOrderAt}, ${change.orderedAt.toISOString()}::timestamptz)`,
          }
        : {}),
    })
    .where(eq(customers.id, customerId));
}
