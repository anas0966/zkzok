/**
 * The customers module's public entry (P4-08): a store's customers keyed by phone, their
 * addresses and the team's notes; the link from orders; and the admin's services.
 * @module customers
 */
export { CustomerError, type CustomerErrorCode } from './errors.ts';
export { CustomerAddressValueType, registerCustomersGraphql } from './graphql.ts';
export * from './rules.ts';
export { customerAddresses, customerNotes, customers } from './schema.ts';
export {
  applyCustomerOrderTotals,
  findOrCreateOrderCustomer,
  type OrderCustomerContact,
} from './order-link.ts';
export {
  CUSTOMER_SORTS,
  addCustomerNote,
  collectStoreCustomer,
  createStoreCustomer,
  deleteCustomerAddress,
  findStoreCustomer,
  listStoreCustomers,
  applyCustomerAddressDeletion,
  saveCustomerAddress,
  updateStoreCustomer,
  writeCustomerAddress,
  type CustomerAddressWrite,
  type CustomerListItem,
  type CustomerListPage,
  type CustomerListQuery,
  type CustomerMember,
  type CustomerSort,
  type StoreCustomer,
  type StoreCustomerAddress,
} from './service.ts';
