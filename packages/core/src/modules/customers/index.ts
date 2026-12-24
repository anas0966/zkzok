/**
 * The customers module's public entry (P4-08): a store's customers keyed by phone, their
 * addresses and the team's notes; the link from orders; and the admin's services.
 * @module customers
 */
export { CustomerError, type CustomerErrorCode } from './errors.ts';
export { CustomerAddressValueType, registerCustomersGraphql } from './graphql.ts';
export * from './rules.ts';
export {
  customerAddresses,
  customerNotes,
  customerSessions,
  customerSignInCodes,
  customers,
} from './schema.ts';
export {
  applyCustomerOrderTotals,
  findOrCreateOrderCustomer,
  type OrderCustomerContact,
} from './order-link.ts';
export {
  CUSTOMER_SORTS,
  addCustomerNote,
  collectOwnCustomer,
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
  type OwnCustomer,
  type StoreCustomerAddress,
} from './service.ts';
export {
  SESSION_DAYS,
  SIGN_IN_CODE_ATTEMPTS,
  confirmCustomerSignIn,
  deleteOwnCustomerAddress,
  revokeCustomerSession,
  parseSignInContact,
  readCustomerSession,
  readOwnCustomer,
  saveOwnCustomerAddress,
  saveOwnCustomerDetails,
  sendCustomerSignInCode,
  type CustomerAccountDependencies,
  type CustomerSessionStarted,
  type SignInCodeSent,
  type SignInContact,
} from './account.ts';
