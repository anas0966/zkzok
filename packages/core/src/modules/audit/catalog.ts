/**
 * What the audit log records (P1-07; products and inventory in P2-11; the online store in P3-06b,
 * its menus, redirects and domains in P3-10; apps, payments and billing in P5-14): every
 * action with its category, so the admin can filter by type and describe each event in its
 * own language. Dependency-free, so the
 * browser can import it (`@zkzok/core/audit/catalog`).
 * @module audit
 */

/** The actions recorded, grouped by category (the part before the dot). */
export const AUDIT_ACTIONS = [
  'store.created',
  'store.detailsUpdated',
  'store.marketsUpdated',
  'store.planChosen',
  'store.planChanged',
  'store.subscriptionScheduled',
  'store.cardSaved',
  'store.archived',
  'store.restored',
  'store.paymentsChanged',
  'store.checkoutChanged',
  'store.shippingZoneSaved',
  'store.shippingZoneDeleted',
  'store.shippingCodChanged',
  'store.taxRegionSaved',
  'store.taxRegionDeleted',
  'store.taxSettingsChanged',
  'store.messageChanged',
  'store.cartRecoveryChanged',
  'store.appInstalled',
  'store.appUninstalled',
  // Payment apps' connections before ADR-0032 (kept for the rows recorded then).
  'store.paymentAppConnected',
  'store.paymentAppDisconnected',
  'store.appConnected',
  'store.shippingPackageSaved',
  'store.shippingPackageDeleted',
  'store.appDisconnected',
  'store.appAccessApproved',
  'store.verificationUpdated',
  'store.verificationSubmitted',
  'order.markedPaid',
  'order.confirmed',
  'order.cancelled',
  'order.fulfilled',
  'order.delivered',
  'order.returnCreated',
  'order.returnApproved',
  'order.returnDeclined',
  'order.returnReceived',
  'order.returnClosed',
  'order.refunded',
  'order.refundRequested',
  'order.refundApproved',
  'order.refundDeclined',
  'order.cartReminderSent',
  'customer.created',
  'customer.updated',
  'role.created',
  'role.updated',
  'role.deleted',
  'team.invited',
  'team.inviteResent',
  'team.inviteRevoked',
  'team.joined',
  'team.accessChanged',
  'team.memberRemoved',
  'team.ownershipTransferred',
  'security.signInFailed',
  'security.passwordReset',
  'security.twoFactorEnabled',
  'security.twoFactorDisabled',
  'security.passkeyAdded',
  'security.passkeyRemoved',
  'product.deleted',
  'product.statusChanged',
  'product.pricesChanged',
  'product.marketPricesChanged',
  'product.collectionsDeleted',
  'product.importStarted',
  'product.importFinished',
  'inventory.adjusted',
  'inventory.transferSent',
  'inventory.transferReceived',
  'inventory.transferCancelled',
  'inventory.shareMoved',
  'inventory.locationCreated',
  'inventory.locationArchived',
  'inventory.locationRestored',
  'inventory.locationLinked',
  'inventory.locationUnlinked',
  'inventory.settingsChanged',
  'onlineStore.themePublished',
  'onlineStore.pagesDeleted',
  'onlineStore.passwordChanged',
  'onlineStore.trackersChanged',
  'onlineStore.menusDeleted',
  'onlineStore.redirectsDeleted',
  'onlineStore.redirectsImported',
  'onlineStore.synonymsDeleted',
  'onlineStore.domainAdded',
  'onlineStore.domainRemoved',
  'onlineStore.primaryDomainChanged',
  // P5-14: a person's retry, then what the platform did on its own (by "System").
  'billing.paymentRetried',
  'billing.invoicePaid',
  'billing.paymentFailed',
  'billing.storeLocked',
  'billing.storeUnlocked',
  'billing.trialEnded',
  'billing.subscriptionEnded',
  'payments.verificationApproved',
  'payments.verificationRejected',
  'payments.disputeOpened',
  'apps.connectionFailed',
] as const;

/** One recorded action. */
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The filter types of screen 86. */
export const AUDIT_CATEGORIES = [
  'store',
  'role',
  'team',
  'security',
  'product',
  'inventory',
  'onlineStore',
  'order',
  'customer',
  'apps',
  'payments',
  'billing',
] as const;

/** One filter type. */
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

/** The security actions, recorded on every account of the person they concern. */
export type SecurityAuditAction = Extract<AuditAction, `security.${string}`>;

/** Who acted: a person, or the platform itself (apps and the AI assistant arrive later). */
export const AUDIT_ACTOR_TYPES = ['user', 'system'] as const;

/** One actor type. */
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

/** Where an action came from (screen 86 "From"). */
export const AUDIT_SOURCES = ['web', 'system'] as const;

/** One source. */
export type AuditSource = (typeof AUDIT_SOURCES)[number];

/** How far back screen 86 looks, in days ("Last 7 days"…). */
export const AUDIT_PERIOD_DAYS = [1, 7, 30, 90, 365] as const;

/**
 * Actions recorded as `store.*` before their area had its own type (P5-14). Their stored
 * name and category stay as written (the log is append-only); the filter and the new rows
 * read the type from here.
 */
const AUDIT_CATEGORY_OVERRIDES: Partial<Record<AuditAction, AuditCategory>> = {
  'store.appInstalled': 'apps',
  'store.appUninstalled': 'apps',
  'store.paymentAppConnected': 'apps',
  'store.paymentAppDisconnected': 'apps',
  'store.appConnected': 'apps',
  'store.appDisconnected': 'apps',
  'store.appAccessApproved': 'apps',
  'store.paymentsChanged': 'payments',
  'store.verificationUpdated': 'payments',
  'store.verificationSubmitted': 'payments',
  'store.planChosen': 'billing',
  'store.planChanged': 'billing',
  'store.subscriptionScheduled': 'billing',
  'store.cardSaved': 'billing',
};

/**
 * Reads an action's category.
 *
 * @param action - The action.
 * @returns Its category.
 */
export function readAuditCategory(action: AuditAction): AuditCategory {
  return (
    AUDIT_CATEGORY_OVERRIDES[action] ?? (action.slice(0, action.indexOf('.')) as AuditCategory)
  );
}

/**
 * Lists the actions of a filter type, whatever their stored category (P5-14).
 *
 * @param category - The filter type.
 * @returns Its actions.
 * @see readAuditCategory - each action's type.
 */
export function listAuditCategoryActions(category: AuditCategory): AuditAction[] {
  return AUDIT_ACTIONS.filter((action) => readAuditCategory(action) === category);
}
