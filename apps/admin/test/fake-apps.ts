// The App Store in memory for the admin's jsdom tests (P5-02, P5-06): the platform's seven apps
// as the API lists them, installs, removals and approvals, an installed app asking for more
// than was approved, and payment apps connected with keys (a key of the other mode, or one
// containing `reject`, is refused; the secret only comes back as its last 4 characters).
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

const MESSAGING_ACCESS: FakeAppAccess[] = [
  { area: 'orders', level: 'view' },
  { area: 'customers', level: 'view' },
];

/** The apps, as the core's catalog lists them. */
export const FAKE_APP_LISTINGS = [
  ['stripe', 'Stripe', 'payments'],
  ['paypal', 'PayPal', 'payments'],
  ['tap', 'Tap', 'payments'],
  ['aramex', 'Aramex', 'shipping'],
  ['smsa', 'SMSA', 'shipping'],
  ['dhl', 'DHL', 'shipping'],
  ['whatsapp', 'WhatsApp Business', 'messaging'],
].map(([id = '', name = '', category = '']) => ({
  id,
  name,
  category,
  access:
    category === 'payments'
      ? PAYMENT_ACCESS
      : category === 'messaging'
        ? MESSAGING_ACCESS
        : SHIPPING_ACCESS,
  plans: [{ id: 'free', monthlyPriceUsd: 0 }],
}));

/** An app's connection as the API returns it (ADR-0032). */
interface FakeAppConnection {
  appId: string;
  category: 'payments' | 'shipping' | 'messaging';
  mode: 'test' | 'live';
  status: 'connected' | 'error';
  problem: string | null;
  secretHint: string;
  publicKey: string | null;
  webhookUrl: string;
  checkedAt: string;
  currencies: string[];
  connectedAt: string;
  lastEvent: { type: string; receivedAt: string } | null;
}

/** The fake's state. */
export const fakeApps: {
  installations: FakeAppInstallation[];
  installs: string[];
  removals: string[];
  approvals: string[];
  connections: FakeAppConnection[];
  /** Every key set sent to connect, as sent. */
  connects: Record<string, string>[];
  /** The payouts page's reads per connected app (P5-07). */
  payouts: Record<string, unknown>[];
  /** The bank transfers waiting, per currency. */
  unpaidTransfers: { currency: string; count: number; amount: number }[];
  /** The couriers' cash on delivery (P5-08). */
  codRemittances: { waiting: Record<string, unknown>[]; shipments: Record<string, unknown>[] };
} = {
  installations: [],
  installs: [],
  removals: [],
  approvals: [],
  connections: [],
  connects: [],
  payouts: [],
  unpaidTransfers: [],
  codRemittances: { waiting: [], shipments: [] },
};

/**
 * Resets the fake: nothing installed.
 */
export function resetFakeApps(): void {
  fakeApps.installations = [];
  fakeApps.installs = [];
  fakeApps.removals = [];
  fakeApps.approvals = [];
  fakeApps.connections = [];
  fakeApps.connects = [];
  fakeApps.payouts = [];
  fakeApps.unpaidTransfers = [];
  fakeApps.codRemittances = { waiting: [], shipments: [] };
}

/**
 * Connects a payment app in the fake, as if done earlier.
 *
 * @param appId - The app.
 * @param change - What differs from a working test-mode connection.
 */
export function addFakeConnection(appId: string, change: Partial<FakeAppConnection> = {}): void {
  fakeApps.connections.push({
    appId,
    category: ['aramex', 'smsa', 'dhl'].includes(appId)
      ? 'shipping'
      : appId === 'whatsapp'
        ? 'messaging'
        : 'payments',
    mode: 'test',
    status: 'connected',
    problem: null,
    secretHint: '4f2a',
    publicKey: 'pk_test_51Nx',
    webhookUrl: `https://api.zkzok.test/payments/v1/webhooks/${appId}/store-done`,
    checkedAt: '2026-12-26T10:42:00.000Z',
    currencies: ['JOD', 'USD'],
    connectedAt: '2026-12-26T10:42:00.000Z',
    lastEvent: null,
    ...change,
  });
}

/**
 * Answers the app connection operations (P5-06, ADR-0032).
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
function answerAppConnectionsGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const appId = typeof variables['appId'] === 'string' ? variables['appId'] : '';
  const connection = () => fakeApps.connections.find((item) => item.appId === appId);
  if (query.includes('query StorePayouts')) {
    return buildGraphqlReply({ storePayouts: fakeApps.payouts });
  }
  if (query.includes('query StoreCodRemittances')) {
    return buildGraphqlReply({ storeCodRemittances: fakeApps.codRemittances });
  }
  if (query.includes('query UnpaidOrderTotals')) {
    return buildGraphqlReply({ unpaidOrderTotals: fakeApps.unpaidTransfers });
  }
  if (query.includes('query AppConnections')) {
    return buildGraphqlReply({
      appConnections: fakeApps.connections.filter(
        (connection) => connection.category === variables['category'],
      ),
    });
  }
  if (query.includes('query AppSetup')) {
    const fields =
      appId === 'paypal'
        ? [
            { name: 'clientId', secret: false },
            { name: 'clientSecret', secret: true },
          ]
        : ['aramex', 'smsa', 'dhl'].includes(appId)
          ? [
              { name: 'accountNumber', secret: false },
              { name: 'apiKey', secret: true },
            ]
          : [
              { name: 'publishableKey', secret: false },
              { name: 'secretKey', secret: true },
            ];
    return buildGraphqlReply({
      appSetup: { fields, currencies: appId === 'paypal' ? ['USD', 'EUR'] : ['JOD', 'USD'] },
    });
  }
  if (query.includes('mutation ConnectApp')) {
    const mode = variables['mode'] === 'live' ? 'live' : 'test';
    const sent = Object.fromEntries(
      (variables['credentials'] as { name: string; value: string }[]).map((item) => [
        item.name,
        item.value,
      ]),
    );
    fakeApps.connects.push(sent);
    const [publicKey = '', secret = ''] = Object.values(sent);
    const saved = connection();
    if (secret === '' && saved?.mode !== mode) {
      return buildGraphqlRefusal('VALIDATION', Object.keys(sent)[1]);
    }
    if (secret.includes('reject')) return buildGraphqlRefusal('CREDENTIALS_INVALID');
    if (secret !== '' && !secret.includes(`_${mode}_`)) return buildGraphqlRefusal('MODE_MISMATCH');
    fakeApps.connections = fakeApps.connections.filter((item) => item.appId !== appId);
    addFakeConnection(appId, {
      mode,
      publicKey,
      secretHint: secret === '' ? (saved?.secretHint ?? '') : secret.slice(-4),
    });
    return buildGraphqlReply({ connectApp: connection() });
  }
  if (query.includes('mutation CheckAppConnection')) {
    const found = connection();
    return found
      ? buildGraphqlReply({ checkAppConnection: found })
      : buildGraphqlRefusal('NOT_FOUND');
  }
  if (query.includes('mutation DisconnectApp')) {
    fakeApps.connections = fakeApps.connections.filter((item) => item.appId !== appId);
    return buildGraphqlReply({ disconnectApp: appId });
  }
  return null;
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
  const connections = answerAppConnectionsGraphql(query, variables);
  if (connections) return connections;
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
