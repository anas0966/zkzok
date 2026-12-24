/**
 * Customers in the admin's GraphQL schema (P4-08a; screens 20–21): the list and a customer
 * with "customers: view"; adding a customer, changing their details and addresses, and team
 * notes with "customers: edit", adding and changing recorded in the activity log by name.
 * @module customers
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { applyViewerContactLimit, isViewerContactHidden } from '../permissions/index.ts';
import { runStoreAudited, type StoreAuditEntry } from '../stores/index.ts';
import type { CustomerAddress, CustomerAddressInput, CustomerDetailsInput } from './rules.ts';
import {
  CUSTOMER_SORTS,
  addCustomerNote,
  createStoreCustomer,
  deleteCustomerAddress,
  findStoreCustomer,
  listStoreCustomers,
  saveCustomerAddress,
  updateStoreCustomer,
  type CustomerListItem,
  type CustomerListPage,
  type CustomerMember,
  type StoreCustomer,
  type StoreCustomerAddress,
} from './service.ts';

const CustomerSortEnum = builder.enumType('CustomerSort', { values: CUSTOMER_SORTS });

/**
 * Builds the resolver of a customer's phone or email for the member asking: masked when their
 * role hides customers' contact (P4-11).
 *
 * @param field - `phone` or `email`.
 * @returns The resolver.
 * @see applyViewerContactLimit - the mask.
 */
function readViewerCustomerContact(
  field: 'phone' | 'email',
): (
  row: Pick<CustomerListItem, 'storeId' | 'phone' | 'email'>,
  args: unknown,
  context: GraphqlContext,
) => Promise<string | null> {
  return async (row, _args, context) =>
    (await applyViewerContactLimit(context, row.storeId, row))[field];
}

const CustomerListItemType = builder.objectRef<CustomerListItem>('CustomerListItem').implement({
  description: 'A customer in the store’s list (screen 20).',
  fields: (t) => ({
    id: t.exposeID('id'),
    firstName: t.exposeString('firstName'),
    lastName: t.exposeString('lastName'),
    phone: t.string({ nullable: true, resolve: readViewerCustomerContact('phone') }),
    email: t.string({ nullable: true, resolve: readViewerCustomerContact('email') }),
    city: t.exposeString('city', { nullable: true }),
    country: t.exposeString('country', { nullable: true }),
    ordersCount: t.exposeInt('ordersCount'),
    totalSpent: t.expose('totalSpent', { type: 'MinorAmount' }),
    lastOrderAt: t.expose('lastOrderAt', { type: 'DateTime', nullable: true }),
    marketingConsent: t.exposeBoolean('marketingConsent'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
  }),
});

const CustomerListPageType = builder.objectRef<CustomerListPage>('CustomerListPage').implement({
  description: 'A page of the store’s customers.',
  fields: (t) => ({
    items: t.field({ type: [CustomerListItemType], resolve: (page) => [...page.items] }),
    total: t.exposeInt('total'),
    storeTotal: t.exposeInt('storeTotal'),
    page: t.exposeInt('page'),
    pageSize: t.exposeInt('pageSize'),
    pageCount: t.exposeInt('pageCount'),
  }),
});

/** An address's GraphQL type, also an order's shipping address (one type for both). */
export const CustomerAddressValueType = builder
  .objectRef<CustomerAddress>('CustomerAddressValue')
  .implement({
    description: 'An address, as kept and as an order ships to it.',
    fields: (t) => ({
      firstName: t.exposeString('firstName'),
      lastName: t.exposeString('lastName'),
      company: t.exposeString('company', { nullable: true }),
      address1: t.exposeString('address1'),
      address2: t.exposeString('address2', { nullable: true }),
      city: t.exposeString('city'),
      region: t.exposeString('region', { nullable: true }),
      postalCode: t.exposeString('postalCode', { nullable: true }),
      country: t.exposeString('country'),
      phone: t.exposeString('phone', { nullable: true }),
    }),
  });

const CustomerAddressType = builder.objectRef<StoreCustomerAddress>('CustomerAddress').implement({
  description: 'One of a customer’s addresses.',
  fields: (t) => ({
    id: t.exposeID('id'),
    label: t.exposeString('label', { nullable: true }),
    address: t.field({ type: CustomerAddressValueType, resolve: (row) => row.address }),
    isDefault: t.exposeBoolean('isDefault'),
  }),
});

const CustomerNoteType = builder
  .objectRef<StoreCustomer['notes'][number]>('CustomerNote')
  .implement({
    description: 'A team note on a customer.',
    fields: (t) => ({
      id: t.exposeID('id'),
      body: t.exposeString('body'),
      authorName: t.exposeString('authorName', { nullable: true }),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
    }),
  });

const StoreCustomerType = builder.objectRef<StoreCustomer>('StoreCustomer').implement({
  description: 'A customer with their totals, addresses and the team’s notes (screen 21).',
  fields: (t) => ({
    id: t.exposeID('id'),
    firstName: t.exposeString('firstName'),
    lastName: t.exposeString('lastName'),
    phone: t.string({ nullable: true, resolve: readViewerCustomerContact('phone') }),
    email: t.string({ nullable: true, resolve: readViewerCustomerContact('email') }),
    locale: t.exposeString('locale', { nullable: true }),
    ordersCount: t.exposeInt('ordersCount'),
    totalSpent: t.expose('totalSpent', { type: 'MinorAmount' }),
    lastOrderAt: t.expose('lastOrderAt', { type: 'DateTime', nullable: true }),
    marketingConsent: t.exposeBoolean('marketingConsent'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    addresses: t.field({
      type: [CustomerAddressType],
      resolve: (row, _args, context) =>
        Promise.all(
          row.addresses.map(async (entry) => ({
            ...entry,
            address: await applyViewerContactLimit(context, row.storeId, entry.address),
          })),
        ),
    }),
    contactHidden: t.boolean({
      description: 'Whether the member sees the phone and email masked, and cannot change them.',
      resolve: (row, _args, context) => isViewerContactHidden(context, row.storeId),
    }),
    notes: t.field({ type: [CustomerNoteType], resolve: (row) => [...row.notes] }),
  }),
});

const CustomerAddressInputType = builder.inputType('CustomerAddressInput', {
  fields: (t) => ({
    firstName: t.string({ required: true }),
    lastName: t.string({ required: true }),
    company: t.string(),
    address1: t.string({ required: true }),
    address2: t.string(),
    city: t.string({ required: true }),
    region: t.string(),
    postalCode: t.string(),
    country: t.string({ required: true }),
    phone: t.string(),
  }),
});

const CustomerInputType = builder.inputType('CustomerInput', {
  fields: (t) => ({
    firstName: t.string({ required: true }),
    lastName: t.string(),
    phone: t.string(),
    email: t.string(),
    marketingConsent: t.boolean(),
    locale: t.string(),
    address: t.field({ type: CustomerAddressInputType }),
  }),
});

const CustomerAddressWriteInputType = builder.inputType('CustomerAddressWriteInput', {
  fields: (t) => ({
    label: t.string(),
    address: t.field({ type: CustomerAddressInputType, required: true }),
    isDefault: t.boolean(),
  }),
});

/**
 * The member acting through GraphQL.
 *
 * @param context - The request's context.
 * @param userId - The member.
 * @returns The member with their name.
 */
function readCustomerMember(context: GraphqlContext, userId: string): CustomerMember {
  return { userId, name: requireViewer(context).viewer.name };
}

/**
 * The activity log entry of a customer added or changed, by name.
 *
 * @param action - Added or changed.
 * @returns The entry, given the customer.
 */
function buildCustomerAudit(
  action: 'customer.created' | 'customer.updated',
): (customer: StoreCustomer) => StoreAuditEntry {
  return (customer) => ({
    action,
    details: { customerName: `${customer.firstName} ${customer.lastName}`.trim() },
  });
}

/**
 * Adds the customers' queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerCustomersGraphql(): void {
  const readScope = requireStoreArea('customers', 'view');
  const writeScope = requireStoreArea('customers', 'edit');
  builder.queryFields((t) => ({
    storeCustomers: t.field({
      type: CustomerListPageType,
      description: 'A page of the store’s customers (screen 20).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        search: t.arg.string(),
        sort: t.arg({ type: CustomerSortEnum }),
        page: t.arg.int(),
      },
      resolve: (_root, { storeId, search, sort, page }, context) =>
        listStoreCustomers(context.database, requireViewer(context).viewer.userId, storeId, {
          ...(search ? { search } : {}),
          ...(sort ? { sort } : {}),
          ...(page ? { page } : {}),
        }).catch(rethrowAsGraphqlError),
    }),
    storeCustomer: t.field({
      type: StoreCustomerType,
      description: 'A customer with their addresses and notes (screen 21).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), customerId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, customerId }, context) =>
        findStoreCustomer(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          customerId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    createCustomer: t.field({
      type: StoreCustomerType,
      description: 'Adds a customer by hand, with a first address if given.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: CustomerInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            createStoreCustomer(
              database,
              readCustomerMember(context, userId),
              storeId,
              input as CustomerDetailsInput & { address?: CustomerAddressInput | null },
            ),
          buildCustomerAudit('customer.created'),
        ),
    }),
    updateCustomer: t.field({
      type: StoreCustomerType,
      description: 'Changes a customer’s details.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        customerId: t.arg.id({ required: true }),
        input: t.arg({ type: CustomerInputType, required: true }),
      },
      resolve: (_root, { storeId, customerId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            updateStoreCustomer(
              database,
              readCustomerMember(context, userId),
              storeId,
              customerId,
              input,
            ),
          buildCustomerAudit('customer.updated'),
        ),
    }),
    saveCustomerAddress: t.field({
      type: StoreCustomerType,
      description: 'Adds or changes one of a customer’s addresses.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        customerId: t.arg.id({ required: true }),
        addressId: t.arg.id(),
        input: t.arg({ type: CustomerAddressWriteInputType, required: true }),
      },
      resolve: (_root, { storeId, customerId, addressId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveCustomerAddress(
              database,
              readCustomerMember(context, userId),
              storeId,
              customerId,
              addressId ?? null,
              input,
            ),
          buildCustomerAudit('customer.updated'),
        ),
    }),
    deleteCustomerAddress: t.field({
      type: StoreCustomerType,
      description: 'Deletes one of a customer’s addresses.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        customerId: t.arg.id({ required: true }),
        addressId: t.arg.id({ required: true }),
      },
      resolve: (_root, { storeId, customerId, addressId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            deleteCustomerAddress(
              database,
              readCustomerMember(context, userId),
              storeId,
              customerId,
              addressId,
            ),
          buildCustomerAudit('customer.updated'),
        ),
    }),
    addCustomerNote: t.field({
      type: StoreCustomerType,
      description: 'Writes a team note on a customer.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        customerId: t.arg.id({ required: true }),
        body: t.arg.string({ required: true }),
      },
      resolve: (_root, { storeId, customerId, body }, context) =>
        addCustomerNote(
          context.database,
          readCustomerMember(context, requireViewer(context).viewer.userId),
          storeId,
          customerId,
          body,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
}
