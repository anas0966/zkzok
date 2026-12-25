// The App Store in memory for the admin's jsdom tests (P5-02): the platform's six apps as the
// API lists them, installs, removals and approvals, and an installed app asking for more than
// was approved.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** One thing an app asks of a store. */
interface FakeAppAccess {
  area: string;
  level: 'view' | 'edit';
}

/** An app's installation as the API returns it. */
interface FakeAppInstallation {
  appId: string;
  planId: string;
  installedAt: string;
  accessApprovedAt: string | null;
  grantedAccess: FakeAppAccess[];
  missingAccess: FakeAppAccess[];
}

const PAYMENT_ACCESS: FakeAppAccess[] = [
  { area: 'orders', level: 'edit' },
  { area: 'refunds', level: 'edit' },
  { area: 'customers', level: 'view' },
];
const SHIPPING_ACCESS: FakeAppAccess[] = [
  { area: 'orders', level: 'edit' },
  { area: 'customers', level: 'view' },
  { area: 'warehouses', level: 'view' },
];

/** The apps, as the core's catalog lists them. */
export const FAKE_APP_LISTINGS = [
  ['stripe', 'Stripe', 'payments'],
  ['paypal', 'PayPal', 'payments'],
  ['tap', 'Tap', 'payments'],
  ['aramex', 'Aramex', 'shipping'],
  ['smsa', 'SMSA', 'shipping'],
  ['dhl', 'DHL', 'shipping'],
].map(([id = '', name = '', category = '']) => ({
  id,
  name,
  category,
  access: category === 'payments' ? PAYMENT_ACCESS : SHIPPING_ACCESS,
  plans: [{ id: 'free', monthlyPriceUsd: 0 }],
}));

/** The fake's state. */
export const fakeApps: {
  installations: FakeAppInstallation[];
  installs: string[];
  removals: string[];
  approvals: string[];
} = { installations: [], installs: [], removals: [], approvals: [] };

/**
 * Resets the fake: nothing installed.
 */
export function resetFakeApps(): void {
  fakeApps.installations = [];
  fakeApps.installs = [];
  fakeApps.removals = [];
  fakeApps.approvals = [];
}

/**
 * Installs an app in the fake, as if done earlier.
 *
 * @param appId - The app.
 * @param missingAccess - What it asks for beyond the approval.
 */
export function addFakeInstallation(appId: string, missingAccess: FakeAppAccess[] = []): void {
  const listing = FAKE_APP_LISTINGS.find((app) => app.id === appId);
  fakeApps.installations.push({
    appId,
    planId: 'free',
    installedAt: '2026-12-20T09:00:00.000Z',
    accessApprovedAt: null,
    grantedAccess: (listing?.access ?? []).filter(
      (item) => !missingAccess.some((missing) => missing.area === item.area),
    ),
    missingAccess,
  });
}

/**
 * Answers the apps operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another screen's operation.
 */
export function answerAppsGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const appId = typeof variables['appId'] === 'string' ? variables['appId'] : '';
  const installation = () => fakeApps.installations.find((item) => item.appId === appId);
  if (query.includes('query StoreApps')) {
    return buildGraphqlReply({
      storeApps: FAKE_APP_LISTINGS.map((listing) => ({
        listing,
        installation: fakeApps.installations.find((item) => item.appId === listing.id) ?? null,
      })),
    });
  }
  if (query.includes('mutation InstallApp')) {
    if (installation()) return buildGraphqlRefusal('ALREADY_INSTALLED');
    // Payments apps wait for the business's verification (P5-03); the fake's store is not.
    const listing = FAKE_APP_LISTINGS.find((app) => app.id === appId);
    if (listing?.category === 'payments') return buildGraphqlRefusal('VERIFICATION_REQUIRED');
    fakeApps.installs.push(appId);
    addFakeInstallation(appId);
    return buildGraphqlReply({ installApp: installation() });
  }
  if (query.includes('mutation UninstallApp')) {
    fakeApps.removals.push(appId);
    fakeApps.installations = fakeApps.installations.filter((item) => item.appId !== appId);
    return buildGraphqlReply({ uninstallApp: appId });
  }
  if (query.includes('mutation ApproveAppAccess')) {
    const found = installation();
    if (!found) return buildGraphqlRefusal('NOT_FOUND');
    fakeApps.approvals.push(appId);
    found.grantedAccess = [...found.grantedAccess, ...found.missingAccess];
    found.missingAccess = [];
    found.accessApprovedAt = '2026-12-24T10:00:00.000Z';
    return buildGraphqlReply({ approveAppAccess: found });
  }
  return null;
}
