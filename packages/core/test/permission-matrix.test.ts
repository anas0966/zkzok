// Every query and mutation field's scope against an explicit table (docs/tasks/
// P2-11-permissions-audit.md): which area and level a field needs, in a store or across an
// account. A new field without a line here, or a scope that differs, fails the build.
// `signedIn` fields name a record, not its store or account, so their services check the
// permission (tested with each feature).
import { isObjectType, type GraphQLFieldMap } from 'graphql';
import { describe, expect, it } from 'vitest';
import { createGraphqlSchema } from '../src/graphql/index.ts';

const schema = createGraphqlSchema();

/** Arguments every scope function may read; the ids do not matter, only their place. */
const SCOPE_ARGUMENTS = { storeId: 'store', accountId: 'account', id: 'record' };

/**
 * Reads a field's scope as `store:<area>:<level>`, `account:<area>:<level>`, or the plain
 * scope's name (`signedIn`, `public`).
 *
 * @param scopes - The field's `authScopes` option, an object or a function of its arguments.
 * @returns The scope, written the same way as the table below.
 */
function describeFieldScope(scopes: unknown): string {
  const resolved = (
    typeof scopes === 'function'
      ? (scopes as (...input: unknown[]) => unknown)(null, SCOPE_ARGUMENTS, {}, {})
      : scopes
  ) as Record<string, unknown>;
  const names = Object.keys(resolved).sort();
  return names
    .map((name) => {
      const value = resolved[name] as { area?: string; access?: string } | boolean;
      if (name === 'storeAccess' || name === 'accountAccess') {
        const access = value as { area: string | readonly string[]; access: string };
        // Several areas, any of which is enough (P5-14), as `settings|payouts`.
        const area = typeof access.area === 'string' ? access.area : access.area.join('|');
        return `${name === 'storeAccess' ? 'store' : 'account'}:${area}:${access.access}`;
      }
      return name;
    })
    .join('+');
}

/**
 * Lists each root field with its scope.
 *
 * @param fields - The root type's fields.
 * @returns Field name to scope.
 */
function listFieldScopes(fields: GraphQLFieldMap<unknown, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.values(fields).map((field) => {
      const options = field.extensions['pothosOptions'] as { authScopes?: unknown } | undefined;
      return [field.name, describeFieldScope(options?.authScopes)];
    }),
  );
}

/** Query fields and the scope each needs. */
const QUERY_SCOPES: Record<string, string> = {
  accountRoles: 'account:settings:view',
  activityLog: 'account:settings:view',
  backgroundJob: 'store:products:view',
  backgroundJobs: 'store:products:view',
  catalogFacets: 'store:products:view',
  collection: 'store:products:view',
  collectionPreview: 'store:products:view',
  collections: 'store:products:view',
  inventoryMovements: 'store:products:view',
  invitation: 'public',
  location: 'account:warehouses:view',
  locationStock: 'account:warehouses:view',
  locations: 'account:warehouses:view',
  myAccounts: 'signedIn',
  myStores: 'signedIn',
  product: 'store:products:view',
  productImport: 'store:products:view',
  productStock: 'store:products:view',
  products: 'store:products:view',
  setupOptions: 'signedIn',
  // null for a store the person has no role in
  store: 'signedIn',
  storeInventorySettings: 'store:settings:view',
  themeDraft: 'store:onlineStore:view',
  contentPages: 'store:onlineStore:view',
  contentPage: 'store:onlineStore:view',
  menus: 'store:onlineStore:view',
  redirects: 'store:onlineStore:view',
  storePreferences: 'store:onlineStore:view',
  searchSynonyms: 'store:onlineStore:view',
  // the published plans (P5-12)
  billingPlans: 'signedIn',
  storeBilling: 'store:settings|payouts:view',
  planChangePreview: 'store:settings:edit',
  storeDomains: 'store:settings:view',
  storePaymentSettings: 'store:settings:view',
  storeShippingZones: 'store:settings:view',
  storeShippingPackages: 'store:settings:view',
  storeCarriers: 'store:settings:view',
  storeApps: 'store:settings:view',
  appConnection: 'store:settings:view',
  appConnections: 'store:settings:view',
  appSetup: 'store:settings:view',
  storePayouts: 'store:payouts:view',
  storeCodRemittances: 'store:payouts:view',
  orderLabelQuotes: 'store:orders:edit',
  whatsappSignup: 'store:settings:view',
  whatsappTemplates: 'store:settings:view',
  whatsappSends: 'store:settings:view',
  unpaidOrderTotals: 'store:orders:view',
  storeVerification: 'store:settings:view',
  storeTaxRegions: 'store:settings:view',
  storeOrders: 'store:orders:view',
  storeSales: 'store:orders:view',
  storeOrderUsage: 'store:orders:view',
  storeOrder: 'store:orders:view',
  storeReturns: 'store:orders:view',
  storeCustomers: 'store:customers:view',
  storeMessageSettings: 'store:settings:view',
  storeMessagePreview: 'store:settings:view',
  storeCartCheckouts: 'store:orders:view',
  storeCartRecoverySummary: 'store:orders:view',
  storeCartRecovery: 'store:orders:view',
  storeAlertPreferences: 'signedIn',
  storeCustomer: 'store:customers:view',
  storeReturn: 'store:orders:view',
  orderFulfillmentLocations: 'store:orders:view',
  storeTaxSettings: 'store:settings:view',
  storeCheckoutSettings: 'store:settings:view',
  menu: 'store:onlineStore:view',
  themeVersions: 'store:onlineStore:view',
  storeLocations: 'store:settings:view',
  storeStock: 'store:products:view',
  storeStockLocations: 'store:products:view',
  storeLowStock: 'store:products:view',
  subdomainAvailability: 'signedIn',
  teamInvitations: 'account:settings:view',
  teamMembers: 'account:settings:view',
  transfer: 'account:warehouses:view',
  transferStock: 'account:warehouses:edit',
  transfers: 'account:warehouses:view',
  viewer: 'signedIn',
};

/** Mutation fields and the scope each needs. */
const MUTATION_SCOPES: Record<string, string> = {
  // the invited address, in the service
  acceptInvitation: 'signedIn',
  adjustInventory: 'store:products:edit',
  // the account owner only, in the service
  archiveStore: 'signedIn',
  cancelBackgroundJob: 'store:products:edit',
  cancelTransfer: 'account:warehouses:edit',
  checkProductImport: 'store:products:edit',
  chooseStorePlan: 'store:settings:edit',
  confirmMediaUpload: 'store:products:edit',
  createCollection: 'store:products:edit',
  createLocation: 'account:warehouses:edit',
  createProduct: 'store:products:edit',
  createRole: 'account:settings:edit',
  // an owner of the chosen account, in the service
  createStore: 'signedIn',
  createStoreLocation: 'store:settings:edit',
  createTransfer: 'account:warehouses:edit',
  deleteCollections: 'store:products:edit',
  deleteMedia: 'store:products:edit',
  deleteProductTranslation: 'store:products:edit',
  deleteProducts: 'store:products:edit',
  // the role’s account: settings edit, in the service
  deleteRole: 'signedIn',
  inviteTeamMember: 'account:settings:edit',
  linkStoreLocation: 'store:settings:edit',
  receiveTransfer: 'account:warehouses:edit',
  removeTeamMember: 'account:settings:edit',
  reorderStoreLocations: 'store:settings:edit',
  requestMediaUpload: 'store:products:edit',
  requestProductImportUpload: 'store:products:edit',
  // the invitation’s account: settings edit, in the service
  resendInvitation: 'signedIn',
  // the account owner only, in the service
  restoreStore: 'signedIn',
  // the invitation’s account: settings edit, in the service
  revokeInvitation: 'signedIn',
  saveProductTranslation: 'store:products:edit',
  saveStoreInventorySettings: 'store:settings:edit',
  saveThemeDraft: 'store:onlineStore:edit',
  createContentPage: 'store:onlineStore:edit',
  updateContentPage: 'store:onlineStore:edit',
  setContentPagesPublished: 'store:onlineStore:edit',
  deleteContentPages: 'store:onlineStore:edit',
  createMenu: 'store:onlineStore:edit',
  updateMenu: 'store:onlineStore:edit',
  deleteMenu: 'store:onlineStore:edit',
  createRedirect: 'store:onlineStore:edit',
  updateRedirect: 'store:onlineStore:edit',
  deleteRedirects: 'store:onlineStore:edit',
  importRedirects: 'store:onlineStore:edit',
  createSearchSynonyms: 'store:onlineStore:edit',
  // a store's subscription (P5-12)
  startBillingCardSetup: 'store:settings:edit',
  saveBillingCard: 'store:settings:edit',
  retryStorePayment: 'store:settings:edit',
  updateStorePlan: 'store:settings:edit',
  scheduleSubscriptionEnd: 'store:settings:edit',
  updateSearchSynonyms: 'store:onlineStore:edit',
  deleteSearchSynonyms: 'store:onlineStore:edit',
  saveStorePreferences: 'store:onlineStore:edit',
  addStoreDomain: 'store:settings:edit',
  verifyStoreDomain: 'store:settings:edit',
  verifyStoreSenderDomain: 'store:settings:edit',
  saveStorePaymentSettings: 'store:settings:edit',
  saveShippingZone: 'store:settings:edit',
  saveStoreTaxRegion: 'store:settings:edit',
  deleteStoreTaxRegion: 'store:settings:edit',
  saveStoreTaxSettings: 'store:settings:edit',
  updateShippingZoneCod: 'store:settings:edit',
  deleteShippingZone: 'store:settings:edit',
  saveShippingPackage: 'store:settings:edit',
  connectWhatsappNumber: 'store:settings:edit',
  retryWhatsappTemplates: 'store:settings:edit',
  deleteShippingPackage: 'store:settings:edit',
  installApp: 'store:settings:edit',
  uninstallApp: 'store:settings:edit',
  connectApp: 'store:settings:edit',
  checkAppConnection: 'store:settings:edit',
  disconnectApp: 'store:settings:edit',
  approveAppAccess: 'store:settings:edit',
  saveVerificationBusiness: 'store:settings:edit',
  saveVerificationOwner: 'store:settings:edit',
  deleteVerificationOwner: 'store:settings:edit',
  startOwnerIdentityCheck: 'store:settings:edit',
  requestVerificationDocumentUpload: 'store:settings:edit',
  confirmVerificationDocument: 'store:settings:edit',
  submitStoreVerification: 'store:settings:edit',
  markOrderPaid: 'store:orders:edit',
  confirmOrderManually: 'store:orders:edit',
  cancelOrder: 'store:orders:edit',
  addOrderNote: 'store:orders:edit',
  createOrderFulfillment: 'store:orders:edit',
  markFulfillmentDelivered: 'store:orders:edit',
  createCustomer: 'store:customers:edit',
  updateCustomer: 'store:customers:edit',
  saveCustomerAddress: 'store:customers:edit',
  saveStoreMessageSetting: 'store:settings:edit',
  sendCartReminder: 'store:orders:edit',
  saveStoreCartRecovery: 'store:settings:edit',
  saveStoreAlertPreference: 'signedIn',
  deleteCustomerAddress: 'store:customers:edit',
  addCustomerNote: 'store:customers:edit',
  createOrderReturn: 'store:orders:edit',
  approveOrderReturn: 'store:orders:edit',
  rejectOrderReturn: 'store:orders:edit',
  markOrderReturnReceived: 'store:orders:edit',
  closeOrderReturn: 'store:orders:edit',
  createOrderRefund: 'store:refunds:edit',
  approveOrderRefund: 'store:refunds:edit',
  rejectOrderRefund: 'store:refunds:edit',
  saveStoreCheckoutSettings: 'store:settings:edit',
  setPrimaryStoreDomain: 'store:settings:edit',
  removeStoreDomain: 'store:settings:edit',
  publishTheme: 'store:onlineStore:edit',
  createThemePreview: 'store:onlineStore:view',
  saveVariantMarketPrices: 'store:products:edit',
  scanProductImport: 'store:products:edit',
  sendTransfer: 'account:warehouses:edit',
  setCollectionsPublished: 'store:products:edit',
  setLocationArchived: 'account:warehouses:edit',
  setProductMedia: 'store:products:edit',
  setProductsStatus: 'store:products:edit',
  startProductImport: 'store:products:edit',
  // the account owner only, in the service
  transferAccountOwnership: 'signedIn',
  unlinkStoreLocation: 'store:settings:edit',
  updateCollection: 'store:products:edit',
  updateLocation: 'account:warehouses:edit',
  updateProduct: 'store:products:edit',
  // the role’s account: settings edit, in the service
  updateRole: 'signedIn',
  updateStoreDetails: 'store:settings:edit',
  updateStoreLocation: 'store:settings:edit',
  updateStoreMarkets: 'store:settings:edit',
  updateTeamMember: 'account:settings:edit',
};

describe('permission matrix', () => {
  it('gives every query field the scope of the table', () => {
    const query = schema.getQueryType();
    if (!isObjectType(query)) throw new Error('missing root type');
    expect(listFieldScopes(query.getFields())).toEqual(QUERY_SCOPES);
  });

  it('gives every mutation field the scope of the table', () => {
    const mutation = schema.getMutationType();
    if (!isObjectType(mutation)) throw new Error('missing root type');
    expect(listFieldScopes(mutation.getFields())).toEqual(MUTATION_SCOPES);
  });
});
