/**
 * The store's customers in the admin (P4-08a; screens 20–21): a page of customers searched by
 * name, phone or email and sorted by when they joined, what they spent or how many orders they
 * placed; a customer with their addresses and the team's notes; and with "customers: edit",
 * adding a customer, changing their details and addresses, and writing notes. The address
 * writes are shared with the shopper's account (P4-08c).
 * @module customers
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, count, desc, eq, ilike, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { isUniqueViolation } from '../../errors.ts';
import { matchSearchText } from '../catalog/index.ts';
import {
  isCustomerContactHidden,
  maskCustomerContact,
  resolveStoreAreaScope,
  type RequiredAccess,
} from '../permissions/index.ts';
import { CustomerError } from './errors.ts';
import {
  MAX_ADDRESS_LABEL_LENGTH,
  MAX_CUSTOMER_ADDRESSES,
  MAX_CUSTOMER_NOTE_LENGTH,
  parseCustomerAddress,
  parseCustomerDetails,
  readOptionalCustomerText,
  type CustomerAddress,
  type CustomerAddressInput,
  type CustomerDetailsInput,
} from './rules.ts';
import { customerAddresses, customerNotes, customers } from './schema.ts';

/** How the list sorts. */
export const CUSTOMER_SORTS = ['newest', 'spent', 'orders', 'lastOrder'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

const LIST_QUERY = z.object({
  search: z.string().trim().max(100).optional(),
  sort: z.enum(CUSTOMER_SORTS).default('newest'),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export type CustomerListQuery = z.input<typeof LIST_QUERY>;

/** A customer row (screen 20). */
export interface CustomerListItem {
  readonly id: string;
  /** Its store (the admin's contact limit is read per store, P4-11). */
  readonly storeId: string;
  readonly firstName: string;
  readonly lastName: string;
  /** None for a shopper who signed in by email only (P4-08c). */
  readonly phone: string | null;
  readonly email: string | null;
  /** The default address's city and country, if any. */
  readonly city: string | null;
  readonly country: string | null;
  readonly ordersCount: number;
  readonly totalSpent: number;
  readonly lastOrderAt: Date | null;
  readonly marketingConsent: boolean;
  readonly createdAt: Date;
}

/** A page of customers. */
export interface CustomerListPage {
  readonly items: readonly CustomerListItem[];
  /** Customers matching the search. */
  readonly total: number;
  /** Customers in the store. */
  readonly storeTotal: number;
  readonly page: number;
  readonly pageSize: number;
  readonly pageCount: number;
}

/** A customer's address as kept. */
export interface StoreCustomerAddress {
  readonly id: string;
  readonly label: string | null;
  readonly address: CustomerAddress;
  readonly isDefault: boolean;
}

/** A customer with their addresses and the team's notes (screen 21). */
export interface StoreCustomer extends Omit<CustomerListItem, 'city' | 'country'> {
  readonly locale: 'ar' | 'en' | null;
  readonly addresses: readonly StoreCustomerAddress[];
  readonly notes: readonly {
    readonly id: string;
    readonly body: string;
    readonly authorName: string | null;
    readonly createdAt: Date;
  }[];
}

/** A member acting on customers. */
export interface CustomerMember {
  readonly userId: string;
  readonly name: string;
}

/** An address as saved: its label, the address, and whether it is the default. */
export interface CustomerAddressWrite {
  readonly label?: string | null | undefined;
  readonly address: CustomerAddressInput;
  readonly isDefault?: boolean | null | undefined;
}

/**
 * Checks the person's access to the store's customers.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (an archived store).
 * @see resolveStoreAreaScope - the access check.
 */
async function requireCustomersAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<{
  readonly userId: string;
  readonly accountId: string;
  readonly storeId: string;
  /** Whether the member's role hides customers' contact (P4-11). */
  readonly contactHidden: boolean;
}> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'customers', required);
  if (typeof scope === 'string') {
    throw new CustomerError(scope === 'ARCHIVED' ? 'INVALID_STATE' : scope);
  }
  return { ...scope.context, contactHidden: isCustomerContactHidden(scope.access) };
}

/**
 * The condition of a search: part of the name or email (Arabic folded), or of the phone's
 * digits.
 *
 * @param search - The typed search.
 * @returns Its condition, or `undefined` without one.
 */
function buildCustomerSearch(search: string | undefined): SQL | undefined {
  const text = search?.trim() ?? '';
  if (text === '') return undefined;
  const digits = text.replace(/\D/gu, '');
  return or(
    matchSearchText(sql`${customers.firstName} || ' ' || ${customers.lastName}`, text),
    matchSearchText(customers.email, text),
    ...(digits.length >= 4 ? [ilike(customers.phone, `%${digits}%`)] : []),
  );
}

/** The order of each sort, newest first among equals. */
const SORT_ORDER: Readonly<Record<CustomerSort, SQL[]>> = {
  newest: [desc(customers.createdAt), desc(customers.id)],
  spent: [desc(customers.totalSpent), desc(customers.createdAt)],
  orders: [desc(customers.ordersCount), desc(customers.createdAt)],
  lastOrder: [sql`${customers.lastOrderAt} desc nulls last`, desc(customers.createdAt)],
};

/**
 * Lists the store's customers (screen 20): searched, sorted, a page at a time, with how many
 * match and how many the store has.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs customers: view).
 * @param storeId - The store.
 * @param query - The search, sort and page.
 * @returns The page.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` naming the field.
 */
export async function listStoreCustomers(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: CustomerListQuery = {},
): Promise<CustomerListPage> {
  const parsed = LIST_QUERY.safeParse(query);
  if (!parsed.success) {
    throw new CustomerError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'query'));
  }
  const { search, sort, page, pageSize } = parsed.data;
  const context = await requireCustomersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, async (tx) => {
    const where = and(eq(customers.storeId, storeId), buildCustomerSearch(search));
    const rows = await tx
      .select({ customer: customers, address: customerAddresses.address })
      .from(customers)
      .leftJoin(
        customerAddresses,
        and(eq(customerAddresses.customerId, customers.id), eq(customerAddresses.isDefault, true)),
      )
      .where(where)
      .orderBy(...SORT_ORDER[sort])
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const [matching] = await tx.select({ total: count() }).from(customers).where(where);
    const [all] = await tx
      .select({ total: count() })
      .from(customers)
      .where(eq(customers.storeId, storeId));
    const total = matching?.total ?? 0;
    return {
      items: rows.map(({ customer, address }) => ({
        id: customer.id,
        storeId,
        firstName: customer.firstName,
        lastName: customer.lastName,
        phone: customer.phone,
        email: customer.email,
        city: address?.city ?? null,
        country: address?.country ?? null,
        ordersCount: customer.ordersCount,
        totalSpent: customer.totalSpent,
        lastOrderAt: customer.lastOrderAt,
        marketingConsent: customer.marketingConsent,
        createdAt: customer.createdAt,
      })),
      total,
      storeTotal: all?.total ?? 0,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
    };
  });
}

/** A customer as the shopper sees themselves: without the team's notes (P4-08c). */
export type OwnCustomer = Omit<StoreCustomer, 'notes'>;

/**
 * Reads a customer with their addresses (the default first), without the team's notes: what
 * the shopper's own account shows.
 *
 * @param tx - The store's transaction.
 * @param customerId - The customer.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`.
 */
export async function collectOwnCustomer(
  tx: TenantTransaction,
  customerId: string,
): Promise<OwnCustomer> {
  if (!z.uuid().safeParse(customerId).success) throw new CustomerError('NOT_FOUND');
  const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) throw new CustomerError('NOT_FOUND');
  const addresses = await tx
    .select()
    .from(customerAddresses)
    .where(eq(customerAddresses.customerId, customerId))
    .orderBy(desc(customerAddresses.isDefault), asc(customerAddresses.createdAt));
  return {
    id: customer.id,
    storeId: customer.storeId,
    firstName: customer.firstName,
    lastName: customer.lastName,
    phone: customer.phone,
    email: customer.email,
    locale: customer.locale,
    ordersCount: customer.ordersCount,
    totalSpent: customer.totalSpent,
    lastOrderAt: customer.lastOrderAt,
    marketingConsent: customer.marketingConsent,
    createdAt: customer.createdAt,
    addresses: addresses.map((row) => ({
      id: row.id,
      label: row.label,
      address: row.address,
      isDefault: row.isDefault,
    })),
  };
}

/**
 * Reads a customer with their addresses (the default first) and the team's notes (newest
 * first), as the admin shows them.
 *
 * @param tx - The store's transaction.
 * @param customerId - The customer.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`.
 * @see collectOwnCustomer - the customer without the notes.
 */
export async function collectStoreCustomer(
  tx: TenantTransaction,
  customerId: string,
): Promise<StoreCustomer> {
  const customer = await collectOwnCustomer(tx, customerId);
  const notes = await tx
    .select()
    .from(customerNotes)
    .where(eq(customerNotes.customerId, customerId))
    .orderBy(desc(customerNotes.createdAt), desc(customerNotes.id));
  return {
    ...customer,
    notes: notes.map((row) => ({
      id: row.id,
      body: row.body,
      authorName: row.authorName,
      createdAt: row.createdAt,
    })),
  };
}

/**
 * Reads one of the store's customers (screen 21).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs customers: view).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findStoreCustomer(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  customerId: string,
): Promise<StoreCustomer> {
  const context = await requireCustomersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, (tx) => collectStoreCustomer(tx, customerId));
}

/**
 * Runs a change of a customer with "customers: edit", the customer read again after.
 *
 * @param client - The database client.
 * @param member - Who changes it.
 * @param storeId - The store.
 * @param customerId - The customer, or `null` for a change that makes one.
 * @param change - The change, given the transaction; returns the customer's id.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE`, and what the change throws;
 *   `VALIDATION` (`phone`) for a phone another customer has.
 */
async function runCustomerChange(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  customerId: string | null,
  change: (tx: TenantTransaction, scope: { readonly contactHidden: boolean }) => Promise<string>,
): Promise<StoreCustomer> {
  const context = await requireCustomersAccess(client, member.userId, storeId, 'edit');
  if (customerId !== null && !z.uuid().safeParse(customerId).success) {
    throw new CustomerError('NOT_FOUND');
  }
  try {
    return await runInTenantContext(client, context, async (tx) => {
      if (customerId !== null) {
        const [found] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.id, customerId))
          .for('update');
        if (!found) throw new CustomerError('NOT_FOUND');
      }
      return collectStoreCustomer(tx, await change(tx, context));
    });
  } catch (error) {
    if (isUniqueViolation(error, 'customers_store_phone_unique')) {
      throw new CustomerError('VALIDATION', 'phone');
    }
    throw error;
  }
}

/**
 * Adds a customer by hand (screen 20's "Add customer"), with a first address if given.
 *
 * @param client - The database client.
 * @param member - Who adds them (needs customers: edit).
 * @param storeId - The store.
 * @param input - Their details, and an address.
 * @returns The customer.
 * @throws CustomerError `FORBIDDEN`, `VALIDATION` naming the field (`phone` for one taken).
 */
export async function createStoreCustomer(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  input: CustomerDetailsInput & { readonly address?: CustomerAddressInput | null },
): Promise<StoreCustomer> {
  const details = parseCustomerDetails(input);
  const address = input.address ? parseCustomerAddress(input.address) : null;
  return runCustomerChange(client, member, storeId, null, async (tx) => {
    const [created] = await tx
      .insert(customers)
      .values({ storeId, ...details })
      .returning({ id: customers.id });
    if (!created) throw new Error('The customer was not saved.');
    if (address) {
      await tx
        .insert(customerAddresses)
        .values({ customerId: created.id, storeId, address, isDefault: true });
    }
    return created.id;
  });
}

/**
 * Changes a customer's details. A member whose role hides customers' contact (P4-11) keeps
 * the phone and email as they are: left out, or sent back as shown (masked), they stay; a
 * different one is refused.
 *
 * @param client - The database client.
 * @param member - Who changes them (needs customers: edit).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param input - The details.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN` (also naming `phone` or `email` changed under
 *   the limit), `VALIDATION` naming the field.
 */
export async function updateStoreCustomer(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  customerId: string,
  input: CustomerDetailsInput,
): Promise<StoreCustomer> {
  return runCustomerChange(client, member, storeId, customerId, async (tx, { contactHidden }) => {
    const details = parseCustomerDetails(
      contactHidden ? await applyHiddenCustomerContact(tx, customerId, input) : input,
    );
    await tx
      .update(customers)
      .set({ ...details, updatedAt: new Date() })
      .where(eq(customers.id, customerId));
    return customerId;
  });
}

/**
 * Reads the value a member whose role hides customers' contact may leave in a field: the
 * stored one, when the field was left out or sent back as shown (masked) or unchanged.
 *
 * @param field - `phone` or `email`.
 * @param sent - What was sent.
 * @param kept - What is stored.
 * @returns The stored value.
 * @throws CustomerError `FORBIDDEN` naming the field, for a different value.
 */
function readUnchangedContact(
  field: 'phone' | 'email',
  sent: string | null | undefined,
  kept: string | null,
): string | null {
  const shown = maskCustomerContact({ [field]: kept })[field] ?? null;
  if (sent !== undefined && sent !== kept && sent !== shown) {
    throw new CustomerError('FORBIDDEN', field);
  }
  return kept;
}

/**
 * Keeps a customer's stored phone and email in a change by a member whose role hides them
 * (P4-11).
 *
 * @param tx - The store's transaction (the customer locked).
 * @param customerId - The customer.
 * @param input - The details sent.
 * @returns The details with the stored phone and email.
 * @throws CustomerError `FORBIDDEN` naming `phone` or `email`.
 * @see readUnchangedContact - each field.
 */
async function applyHiddenCustomerContact(
  tx: TenantTransaction,
  customerId: string,
  input: CustomerDetailsInput,
): Promise<CustomerDetailsInput> {
  const [stored] = await tx
    .select({ phone: customers.phone, email: customers.email })
    .from(customers)
    .where(eq(customers.id, customerId));
  return {
    ...input,
    phone: readUnchangedContact('phone', input.phone, stored?.phone ?? null),
    email: readUnchangedContact('email', input.email, stored?.email ?? null),
  };
}

/**
 * Keeps an address's stored phone in a change by a member whose role hides customers'
 * contact (P4-11); a new address takes the phone typed.
 *
 * @param tx - The store's transaction (the customer locked).
 * @param customerId - The customer.
 * @param addressId - The address changed, or `null` for a new one.
 * @param input - The address sent.
 * @returns The address with its stored phone.
 * @throws CustomerError `FORBIDDEN` naming `phone`.
 * @see readUnchangedContact - the phone.
 */
async function applyHiddenAddressPhone(
  tx: TenantTransaction,
  customerId: string,
  addressId: string | null,
  input: CustomerAddressWrite,
): Promise<CustomerAddressWrite> {
  if (addressId === null) return input;
  const [stored] = await tx
    .select({ address: customerAddresses.address })
    .from(customerAddresses)
    .where(and(eq(customerAddresses.id, addressId), eq(customerAddresses.customerId, customerId)));
  if (!stored) return input;
  return {
    ...input,
    address: {
      ...input.address,
      phone: readUnchangedContact('phone', input.address.phone, stored.address.phone),
    },
  };
}

/**
 * Saves one of a customer's addresses, new or changed: the default one stays alone as the
 * default, and a customer's first address is the default. Shared by the admin and the shopper's
 * own account.
 *
 * @param tx - The store's transaction (the customer locked).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param addressId - The address to change, or `null` to add one.
 * @param input - The label, the address, and whether it is the default.
 * @returns Resolves once saved.
 * @throws CustomerError `NOT_FOUND` (an address not theirs), `VALIDATION` naming the field
 *   (`addresses` when they have the most already).
 */
export async function writeCustomerAddress(
  tx: TenantTransaction,
  storeId: string,
  customerId: string,
  addressId: string | null,
  input: CustomerAddressWrite,
): Promise<void> {
  const address = parseCustomerAddress(input.address);
  const label = readOptionalCustomerText(input.label, 'label', MAX_ADDRESS_LABEL_LENGTH);
  const kept = await tx
    .select({ id: customerAddresses.id })
    .from(customerAddresses)
    .where(eq(customerAddresses.customerId, customerId));
  if (addressId !== null && !kept.some((row) => row.id === addressId)) {
    throw new CustomerError('NOT_FOUND');
  }
  if (addressId === null && kept.length >= MAX_CUSTOMER_ADDRESSES) {
    throw new CustomerError('VALIDATION', 'addresses');
  }
  const isDefault = input.isDefault === true || kept.length === 0;
  if (isDefault) {
    await tx
      .update(customerAddresses)
      .set({ isDefault: false })
      .where(eq(customerAddresses.customerId, customerId));
  }
  if (addressId === null) {
    await tx.insert(customerAddresses).values({ customerId, storeId, label, address, isDefault });
    return;
  }
  await tx
    .update(customerAddresses)
    .set({ label, address, ...(isDefault ? { isDefault } : {}) })
    .where(eq(customerAddresses.id, addressId));
}

/**
 * Deletes one of a customer's addresses; the oldest left becomes the default when it was.
 *
 * @param tx - The store's transaction (the customer locked).
 * @param customerId - The customer.
 * @param addressId - The address.
 * @returns Resolves once deleted.
 * @throws CustomerError `NOT_FOUND` (an address not theirs).
 */
export async function applyCustomerAddressDeletion(
  tx: TenantTransaction,
  customerId: string,
  addressId: string,
): Promise<void> {
  if (!z.uuid().safeParse(addressId).success) throw new CustomerError('NOT_FOUND');
  const [removed] = await tx
    .delete(customerAddresses)
    .where(and(eq(customerAddresses.id, addressId), eq(customerAddresses.customerId, customerId)))
    .returning({ isDefault: customerAddresses.isDefault });
  if (!removed) throw new CustomerError('NOT_FOUND');
  if (!removed.isDefault) return;
  const [next] = await tx
    .select({ id: customerAddresses.id })
    .from(customerAddresses)
    .where(and(eq(customerAddresses.customerId, customerId), ne(customerAddresses.id, addressId)))
    .orderBy(asc(customerAddresses.createdAt))
    .limit(1);
  if (next) {
    await tx
      .update(customerAddresses)
      .set({ isDefault: true })
      .where(eq(customerAddresses.id, next.id));
  }
}

/**
 * Saves one of a customer's addresses from the admin. A member whose role hides customers'
 * contact keeps a changed address's phone as stored (P4-11).
 *
 * @param client - The database client.
 * @param member - Who saves it (needs customers: edit).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param addressId - The address to change, or `null` to add one.
 * @param input - The label, the address, and whether it is the default.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` naming the field.
 * @see writeCustomerAddress - the write.
 */
export async function saveCustomerAddress(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  customerId: string,
  addressId: string | null,
  input: CustomerAddressWrite,
): Promise<StoreCustomer> {
  if (addressId !== null && !z.uuid().safeParse(addressId).success) {
    throw new CustomerError('NOT_FOUND');
  }
  return runCustomerChange(client, member, storeId, customerId, async (tx, { contactHidden }) => {
    const address = contactHidden
      ? await applyHiddenAddressPhone(tx, customerId, addressId, input)
      : input;
    await writeCustomerAddress(tx, storeId, customerId, addressId, address);
    return customerId;
  });
}

/**
 * Deletes one of a customer's addresses from the admin.
 *
 * @param client - The database client.
 * @param member - Who deletes it (needs customers: edit).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param addressId - The address.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`.
 * @see applyCustomerAddressDeletion - the delete.
 */
export async function deleteCustomerAddress(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  customerId: string,
  addressId: string,
): Promise<StoreCustomer> {
  return runCustomerChange(client, member, storeId, customerId, async (tx) => {
    await applyCustomerAddressDeletion(tx, customerId, addressId);
    return customerId;
  });
}

/**
 * Writes a team note on a customer.
 *
 * @param client - The database client.
 * @param member - Who writes it (needs customers: edit).
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param body - The note.
 * @returns The customer.
 * @throws CustomerError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (`body`) empty or too long.
 */
export async function addCustomerNote(
  client: DatabaseClient,
  member: CustomerMember,
  storeId: string,
  customerId: string,
  body: string,
): Promise<StoreCustomer> {
  const text = readOptionalCustomerText(body, 'body', MAX_CUSTOMER_NOTE_LENGTH);
  if (text === null) throw new CustomerError('VALIDATION', 'body');
  return runCustomerChange(client, member, storeId, customerId, async (tx) => {
    await tx.insert(customerNotes).values({
      customerId,
      storeId,
      body: text,
      authorUserId: member.userId,
      authorName: member.name,
    });
    return customerId;
  });
}
