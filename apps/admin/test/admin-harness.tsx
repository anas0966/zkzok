// The admin's fake API and rendering helpers, shared by the admin's jsdom tests: a session,
// stores, accounts, roles, team and activity in memory, and the catalog (P2-04).
/* eslint-disable @typescript-eslint/explicit-module-boundary-types -- fakes: their shape is what they build. */
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminApp } from '../src/app.tsx';
import { loadAdminCatalog } from '../src/messages.ts';
import { answerCatalogGraphql } from './fake-catalog.ts';
import { answerImportGraphql } from './fake-imports.ts';
import { answerInventoryGraphql } from './fake-inventory.ts';
import { answerSalesGraphql } from './fake-sales.ts';
import { answerVerificationGraphql } from './fake-verification.ts';
import { answerAbandonedGraphql } from './fake-abandoned.ts';
import { answerAppsGraphql } from './fake-apps.ts';
import { answerCustomersGraphql } from './fake-customers.ts';
import { answerNotificationsGraphql } from './fake-notifications.ts';
import { answerWhatsappGraphql } from './fake-whatsapp.ts';
import { answerOrdersGraphql } from './fake-orders.ts';
import { answerReturnsGraphql } from './fake-returns.ts';
import { answerShippingGraphql } from './fake-shipping.ts';
import { answerTaxGraphql } from './fake-taxes.ts';
import { answerBillingGraphql } from './fake-billing.ts';
import { answerDomainGraphql } from './fake-domains.ts';
import { answerOnlineStoreGraphql } from './fake-online-store.ts';

// A signed-in user for the fake API.
export const USER = {
  id: '0193a000-0000-7000-8000-0000000000c1',
  name: 'Rania Odeh',
  email: 'rania@odeh.test',
  twoFactorEnabled: false,
};

// A store as the fake GraphQL API keeps it.
export type FakeStore = Record<string, unknown> & { id: string; name: string; setupStep: string };

// A finished store, so the guard lets signed-in tests into the admin.
export const DONE_STORE: FakeStore = {
  id: 'store-done',
  accountId: 'account-1',
  name: 'Odeh Home',
  subdomain: 'odeh-home',
  address: 'odeh-home.zkzok.com',
  industry: 'home',
  country: 'JO',
  sellingStage: 'online',
  setupStep: 'done',
  languages: ['ar', 'en'],
  defaultLanguage: 'ar',
  currencies: ['JOD', 'USD'],
  defaultCurrency: 'JOD',
  primaryMarket: 'JO',
  otherMarkets: [],
  plan: 'pro',
  billingInterval: 'monthly',
  trialEndsAt: '2026-12-23T10:00:00.000Z',
  status: 'active',
  archivedAt: null,
};

export const TAKEN_SUBDOMAIN = 'taken-shop';

// Answers the wizard's GraphQL operations against an in-memory list of stores.
export function answerGraphql(body: Record<string, unknown>, stores: FakeStore[]): Response {
  const query = String(body['query']);
  const variables = (body['variables'] ?? {}) as Record<string, unknown>;
  const input = (variables['input'] ?? {}) as Record<string, unknown>;
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  const reply = (result: unknown) => new Response(JSON.stringify({ data: result }));
  const find = () => stores.find((store) => store.id === variables['id']) ?? null;
  // The products screens (P2-04), against the fake catalog.
  const catalog = answerCatalogGraphql(
    query,
    variables,
    stores.find((candidate) => candidate.id === variables['id']) ?? stores[0],
  );
  if (catalog) return catalog;
  // The online store screens (P3-06a), against the fake theme.
  const theme = answerOnlineStoreGraphql(
    query,
    variables,
    stores.find((candidate) => candidate.id === variables['id']) ?? stores[0],
  );
  if (theme) return theme;
  // The orders screens (P4-06b), against the fake orders.
  const orders = answerOrdersGraphql(query, variables);
  if (orders) return orders;
  // The customers screens (P4-08b), against the fake customers.
  const customers = answerCustomersGraphql(query, variables);
  if (customers) return customers;
  // The notifications screen (P4-09b), against the fake settings.
  const notifications = answerNotificationsGraphql(query, variables);
  if (notifications) return notifications;
  // The abandoned checkouts screen (P4-10b), against the fake checkouts.
  const abandoned = answerAbandonedGraphql(query, variables);
  if (abandoned) return abandoned;
  // The apps screens (P5-02), against the fake App Store.
  const apps = answerAppsGraphql(query, variables);
  if (apps) return apps;
  // The WhatsApp Business app (P5-10), against the fake signup and templates.
  const whatsapp = answerWhatsappGraphql(query, variables);
  if (whatsapp) return whatsapp;
  // Fulfilment, returns and refunds (P4-07c), on the fake orders.
  const returns = answerReturnsGraphql(query, variables);
  if (returns) return returns;
  // The taxes screen (P4-03d), against the fake taxes.
  const taxes = answerTaxGraphql(query, variables);
  if (taxes) return taxes;
  // The shipping screen (P4-03c), against the fake zones.
  const shipping = answerShippingGraphql(query, variables);
  if (shipping) return shipping;
  // The verification screens (P5-03b), against the fake verification.
  const verification = answerVerificationGraphql(query, variables);
  if (verification) return verification;
  // The payments and checkout screens (P4-03b), against the fake settings.
  const sales = answerSalesGraphql(query, variables);
  if (sales) return sales;
  // The billing screens (P5-12), against the fake billing.
  const billing = answerBillingGraphql(query, variables);
  if (billing) return billing;
  // The domains screen (P3-08b), against the fake domains.
  const domains = answerDomainGraphql(query, variables);
  if (domains) return domains;
  // The inventory screens (P2-07), against the fake stock.
  const stock = answerInventoryGraphql(query, variables);
  if (stock !== undefined) return reply(stock);
  // The product import (P2-10), against the fake imports.
  const imported = answerImportGraphql(query, variables);
  if (imported && 'refused' in imported) {
    const { code, field } = imported.refused as { code: string; field: string };
    return new Response(JSON.stringify({ errors: [{ extensions: { code, field } }] }));
  }
  if (imported !== undefined) return reply(imported);
  if (query.includes('setupOptions')) {
    return reply({
      setupOptions: {
        storefrontDomain: 'zkzok.com',
        trialDays: 14,
        yearlyDiscountPercent: 20,
        plans: [
          { id: 'basic', monthlyPriceUsd: 29, popular: false },
          { id: 'pro', monthlyPriceUsd: 79, popular: true },
          { id: 'advanced', monthlyPriceUsd: 299, popular: false },
        ],
      },
      // The published prices (P5-12): Advanced's differs, as after the platform changed it.
      billingPlans: [
        { id: 'basic', monthlyCents: 2900 },
        { id: 'pro', monthlyCents: 7900 },
        { id: 'advanced', monthlyCents: 24900 },
      ],
    });
  }
  if (query.includes('subdomainAvailability')) {
    const subdomain = String(variables['subdomain']);
    return reply({
      subdomainAvailability: { subdomain, problem: subdomain === TAKEN_SUBDOMAIN ? 'taken' : null },
    });
  }
  if (query.includes('createStore')) {
    if (input['subdomain'] === TAKEN_SUBDOMAIN) {
      return new Response(
        JSON.stringify({
          errors: [{ extensions: { code: 'SUBDOMAIN_TAKEN', field: 'subdomain' } }],
        }),
      );
    }
    const store: FakeStore = {
      ...DONE_STORE,
      ...input,
      id: `store-${String(stores.length + 1)}`,
      name: String(input['name']),
      address: `${String(input['subdomain'])}.zkzok.com`,
      setupStep: 'markets',
      status: 'setup',
      languages: [],
      currencies: [],
      defaultLanguage: null,
      defaultCurrency: null,
      primaryMarket: null,
      plan: null,
      billingInterval: null,
      trialEndsAt: null,
    };
    stores.push(store);
    return reply({ createStore: store });
  }
  // A person with no store belongs to no account yet (the guard then opens the wizard).
  if (query.includes('myAccounts'))
    return reply({ myAccounts: stores.length > 0 ? fakeState.accounts : [] });
  if (query.includes('archiveStore') || query.includes('restoreStore')) {
    const target = find();
    const archiving = query.includes('archiveStore');
    if (target) {
      Object.assign(target, {
        archivedAt: archiving ? '2026-12-09T10:00:00.000Z' : null,
        status: archiving ? 'archived' : 'active',
      });
    }
    return reply({ [archiving ? 'archiveStore' : 'restoreStore']: target });
  }
  const roleAnswer = answerRolesGraphql(query, variables, input);
  if (roleAnswer) return roleAnswer;
  const teamAnswer = answerTeamGraphql(query, variables);
  if (teamAnswer) return teamAnswer;
  const store = find();
  if (query.includes('updateStoreMarkets') && store) {
    Object.assign(store, input, {
      setupStep: store.setupStep === 'markets' ? 'plan' : store.setupStep,
    });
    return reply({ updateStoreMarkets: store });
  }
  if (query.includes('chooseStorePlan') && store) {
    Object.assign(store, input, {
      setupStep: 'done',
      status: 'trial',
      trialEndsAt: '2026-12-23T10:00:00.000Z',
    });
    return reply({ chooseStorePlan: store });
  }
  if (query.includes('store(id')) return reply({ store });
  if (query.includes('myStores')) return reply({ myStores: stores });
  return new Response(JSON.stringify({ errors: [{ extensions: { code: 'INTERNAL' } }] }));
}

// The fake account's roles (screen 85), shared by the roles tests and reset in each.
export const ROLE_AREAS = [
  'orders',
  'refunds',
  'products',
  'customers',
  'marketing',
  'analytics',
  'payouts',
  'warehouses',
  'settings',
  'ai',
];
// A role with the given levels (others none).
export const fakeRole = (
  id: string,
  name: string,
  template: string | null,
  levels: Record<string, string> = {},
  memberCount = 0,
) => ({
  id,
  name,
  template,
  memberCount,
  permissions: ROLE_AREAS.map((area) => ({ area, level: levels[area] ?? 'none', export: false })),
  limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
});

// Answers the roles operations, or `null` for other operations.
export function answerRolesGraphql(
  query: string,
  variables: Record<string, unknown>,
  input: Record<string, unknown>,
): Response | null {
  const reply = (result: unknown) =>
    // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
    new Response(JSON.stringify({ data: result }));
  const fail = (code: string) =>
    new Response(JSON.stringify({ errors: [{ extensions: { code } }] }));
  if (query.includes('accountRoles'))
    return reply({ accountRoles: { ownerCount: 1, roles: fakeState.roles } });
  if (query.includes('createRole')) {
    if (fakeState.roles.some((role) => role.name === input['name'])) return fail('NAME_TAKEN');
    const created = {
      ...fakeRole(`role-${String(fakeState.roles.length + 1)}`, String(input['name']), null),
      permissions: input['permissions'] as never,
    };
    fakeState.roles.push(created);
    return reply({ createRole: created });
  }
  if (query.includes('updateRole')) {
    const role = fakeState.roles.find((item) => item.id === variables['id']);
    if (role) Object.assign(role, { permissions: input['permissions'], limits: input['limits'] });
    return reply({ updateRole: role });
  }
  if (query.includes('deleteRole')) {
    const role = fakeState.roles.find((item) => item.id === variables['id']);
    if (role && role.memberCount > 0) return fail('ROLE_IN_USE');
    fakeState.roles = fakeState.roles.filter((item) => item.id !== variables['id']);
    return reply({ deleteRole: true });
  }
  return null;
}

// The fake account: its owner may do everything.
export const FAKE_ACCOUNT = {
  id: 'account-1',
  name: 'Odeh Retail',
  isOwner: true,
  twoFactorSetupRequired: false,
  permissions: ROLE_AREAS.map((area) => ({ area, level: 'edit', export: true })),
};

// The accounts the fake API answers with (the switcher tests add a second one).

// The fake team (screen 09), shared by the team tests and reset in each.
export const fakeMember = (
  userId: string,
  name: string,
  stores: { roleId: string; roleName: string; roleTemplate: string | null }[],
  extra: Record<string, unknown> = {},
) => ({
  userId,
  name,
  email: `${name.split(' ')[0]?.toLowerCase() ?? 'x'}@odeh.test`,
  isOwner: false,
  twoFactorEnabled: true,
  twoFactorRequired: false,
  lastActiveAt: null,
  joinedAt: '2026-12-01T10:00:00.000Z',
  stores: stores.map((store) => ({ storeId: 'store-done', storeName: 'Odeh Home', ...store })),
  ...extra,
});

// The fake activity log (screen 86): two pages.
const fakeEvent = (id: string, action: string, details: Record<string, unknown>, extra = {}) => ({
  id,
  occurredAt: new Date().toISOString(),
  actorType: 'user',
  actorUserId: 'user-lina',
  actorName: 'Lina Khalil',
  action,
  category: action.slice(0, action.indexOf('.')),
  storeIds: ['store-done'],
  details: JSON.stringify(details),
  source: 'web',
  ipMasked: '94.249.x.x',
  ...extra,
});
export const fakeEvents = [
  fakeEvent('event-1', 'team.invited', {
    email: 'sami@odeh.test',
    stores: [{ storeName: 'Odeh Home', roleName: 'Accountant', roleTemplate: 'accountant' }],
  }),
  fakeEvent('event-2', 'security.signInFailed', {}, { storeIds: [], actorName: 'Omar Saeed' }),
  fakeEvent(
    'event-3',
    'store.planChosen',
    { storeName: 'Odeh Home', plan: 'pro' },
    {
      occurredAt: '2026-11-30T14:05:00.000Z',
    },
  ),
  // Products and stock (P2-11).
  fakeEvent(
    'event-4',
    'product.deleted',
    { storeName: 'Odeh Home', count: 7, names: ['Linen Shirt', 'Clay Mug'] },
    { occurredAt: '2026-11-30T12:00:00.000Z' },
  ),
  fakeEvent(
    'event-5',
    'inventory.adjusted',
    { storeName: 'Odeh Home', delta: -3, reason: 'damaged', onHand: 9 },
    { occurredAt: '2026-11-30T11:00:00.000Z' },
  ),
  // The online store's events (P3-06 to P3-10), with each detail they are described by.
  fakeEvent(
    'event-6',
    'onlineStore.themePublished',
    { storeName: 'Odeh Home', version: 4 },
    { occurredAt: '2026-11-30T10:00:00.000Z' },
  ),
  fakeEvent(
    'event-7',
    'onlineStore.passwordChanged',
    { storeName: 'Odeh Home', enabled: false },
    { occurredAt: '2026-11-30T09:00:00.000Z' },
  ),
  fakeEvent(
    'event-8',
    'onlineStore.domainAdded',
    { storeName: 'Odeh Home', hostname: 'shop.odeh.test' },
    { occurredAt: '2026-11-30T08:00:00.000Z' },
  ),
  fakeEvent(
    'event-9',
    'onlineStore.redirectsImported',
    { storeName: 'Odeh Home', created: 12, updated: 3, refused: 1 },
    { occurredAt: '2026-11-30T07:00:00.000Z' },
  ),
  fakeEvent(
    'event-10',
    'onlineStore.menusDeleted',
    { storeName: 'Odeh Home', name: 'Footer' },
    { occurredAt: '2026-11-30T06:00:00.000Z' },
  ),
];

// What the invitation link `good` offers (screen 55).
export const FAKE_PREVIEW = {
  accountName: 'Odeh Retail',
  inviterName: 'Ahmad Odeh',
  email: 'lina@odeh.test',
  name: 'Lina',
  twoFactorRequired: false,
  hasAccount: false,
  expiresAt: '2026-12-16T10:00:00.000Z',
  stores: [
    {
      storeId: 'store-done',
      storeName: 'Odeh Home',
      roleName: 'Accountant',
      roleTemplate: 'accountant',
      permissions: ROLE_AREAS.map((area) => ({
        area,
        level: area === 'orders' ? 'view' : 'none',
        export: false,
      })),
    },
  ],
};

// Answers the team operations, or `null` for other operations.
export function answerTeamGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const reply = (result: unknown) =>
    // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
    new Response(JSON.stringify({ data: result }));
  const fail = (code: string) =>
    new Response(JSON.stringify({ errors: [{ extensions: { code } }] }));
  if (query.includes('activityLog')) {
    const after = variables['after'];
    return reply({
      activityLog:
        after === 'page-2'
          ? { events: fakeEvents.slice(2), nextCursor: null }
          : { events: fakeEvents.slice(0, 2), nextCursor: 'page-2' },
    });
  }
  if (query.includes('teamMembers')) return reply({ teamMembers: fakeState.members });
  if (query.includes('teamInvitations')) return reply({ teamInvitations: fakeState.invitations });
  if (query.includes('updateTeamMember')) return reply({ updateTeamMember: true });
  if (query.includes('removeTeamMember')) {
    fakeState.members = fakeState.members.filter((member) => member.userId !== variables['user']);
    return reply({ removeTeamMember: true });
  }
  if (query.includes('transferAccountOwnership')) {
    return variables['confirmation'] === 'Odeh Retail'
      ? reply({ transferAccountOwnership: true })
      : fail('CONFIRMATION_MISMATCH');
  }
  if (query.includes('inviteTeamMember')) {
    const input = variables['input'] as Record<string, unknown>;
    if (fakeState.members.some((member) => member.email === input['email']))
      return fail('ALREADY_MEMBER');
    const invitation = {
      id: `invite-${String(fakeState.invitations.length + 1)}`,
      email: input['email'],
      name: input['name'],
      twoFactorRequired: input['twoFactorRequired'],
      sentAt: '2026-12-09T10:00:00.000Z',
      expiresAt: '2026-12-16T10:00:00.000Z',
      stores: input['stores'],
    };
    fakeState.invitations.push(invitation);
    return reply({ inviteTeamMember: invitation });
  }
  if (query.includes('resendInvitation'))
    return reply({ resendInvitation: { id: variables['id'] } });
  if (query.includes('revokeInvitation')) {
    fakeState.invitations = fakeState.invitations.filter(
      (invitation) => invitation['id'] !== variables['id'],
    );
    return reply({ revokeInvitation: true });
  }
  if (query.includes('acceptInvitation')) {
    return reply({
      acceptInvitation: {
        accountId: 'account-1',
        storeIds: ['store-done'],
        twoFactorSetupRequired: false,
      },
    });
  }
  if (query.includes('invitation(token')) {
    if (variables['token'] === 'good') return reply({ invitation: FAKE_PREVIEW });
    if (variables['token'] === 'known') {
      return reply({ invitation: { ...FAKE_PREVIEW, email: USER.email, hasAccount: true } });
    }
    return fail('INVITATION_INVALID');
  }
  return null;
}

// The fake API's state the tests change (roles, accounts, members, invitations).
export const fakeState: {
  roles: ReturnType<typeof fakeRole>[];
  accounts: Record<string, unknown>[];
  members: ReturnType<typeof fakeMember>[];
  invitations: Record<string, unknown>[];
} = { roles: [], accounts: [FAKE_ACCOUNT], members: [], invitations: [] };

// Paths whose success opens a session (unless sign-in asks for a second step).
export const SESSION_OPENERS = new Set([
  '/auth/sign-in/email',
  '/auth/email-otp/verify-email',
  '/auth/two-factor/verify-totp',
  '/auth/two-factor/verify-backup-code',
  '/auth/passkey/verify-authentication',
  '/auth/invitation/sign-up',
]);

// Fakes the API: health answers ready unless `healthDown`, the session follows sign-in,
// sign-out and two-factor changes, and `routes` overrides any path under /api.
export function stubApi({
  signedIn = false,
  healthDown = false,
  twoFactor = false,
  stores = [DONE_STORE],
  routes = {},
}: {
  signedIn?: boolean;
  healthDown?: boolean;
  twoFactor?: boolean;
  stores?: FakeStore[];
  routes?: Record<string, (body: Record<string, unknown>) => Response>;
} = {}): { requests: { path: string; body: Record<string, unknown>; language: string | null }[] } {
  let session = signedIn;
  let twoFactorEnabled = twoFactor;
  const requests: { path: string; body: Record<string, unknown>; language: string | null }[] = [];
  vi.stubGlobal('fetch', (input: string, init: RequestInit = {}) => {
    const path = input.replace(/^\/api/, '');
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const language = new Headers(init.headers).get('accept-language');
    requests.push({ path, body, language });
    const json = (value: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(value), { status }));
    const override = routes[path];
    if (override) {
      const response = override(body);
      const secondStep = response.headers.get('x-test-two-factor') === 'required';
      if (response.ok && SESSION_OPENERS.has(path) && !secondStep) {
        if (session && path === '/auth/two-factor/verify-totp') twoFactorEnabled = true;
        session = true;
      }
      if (response.ok && path === '/auth/two-factor/disable') twoFactorEnabled = false;
      return Promise.resolve(response);
    }
    if (path === '/health/ready') {
      return healthDown
        ? Promise.reject(new TypeError('Failed to fetch'))
        : json({ status: 'ready' });
    }
    if (path === '/auth/get-session') {
      return json(session ? { user: { ...USER, twoFactorEnabled }, session: {} } : null);
    }
    if (path === '/auth/passkey/list') return json([]);
    if (path === '/graphql') return Promise.resolve(answerGraphql(body, stores));
    if (path === '/auth/sign-out') {
      session = false;
      return json({ success: true });
    }
    return json({ status: true });
  });
  return { requests };
}

// Both catalogs, loaded the way the app loads them.
export const CATALOGS = { en: await loadAdminCatalog('en'), ar: await loadAdminCatalog('ar') };

// The sidebar's navigation (the phone tab bar is also in the DOM, since jsdom applies no CSS).
export async function findSidebarNavigation(name: string): Promise<HTMLElement> {
  return within(await screen.findByRole('complementary')).getByRole('navigation', { name });
}

// Renders the admin at a path.
export function renderAdmin(path: string, locale: 'ar' | 'en' = 'en'): void {
  render(
    <AdminApp
      initialLocale={locale}
      initialCatalog={CATALOGS[locale]}
      history={createMemoryHistory({ initialEntries: [path] })}
    />,
  );
}

export const ok = (): Response => new Response(JSON.stringify({ status: true }), { status: 200 });
// Sign-in that stops before the session: Better Auth asks for the second step.
export const twoFactorRequired = (): Response =>
  new Response(JSON.stringify({ twoFactorRedirect: true }), {
    status: 200,
    headers: { 'x-test-two-factor': 'required' },
  });
export const BACKUP_CODES = ['aaaaa-11111', 'bbbbb-22222', 'ccccc-33333', 'ddddd-44444'];
export const TOTP_URI =
  'otpauth://totp/zkzok:rania%40odeh.test?secret=JBSWY3DPEHPK3PXP&issuer=zkzok';
export const fail = (status: number, code: string): Response =>
  new Response(JSON.stringify({ code, message: code }), { status });

// Matches a text the way it reads, ignoring the isolate marks around message arguments.
export function matchReading(expected: string): (content: string) => boolean {
  return (content) => readText(content) === expected;
}

// A text (or an element's) as it reads, without the isolate marks around message arguments.
export function readText(source: HTMLElement | string): string {
  return (typeof source === 'string' ? source : source.textContent).replace(/[⁦-⁩]/gu, '');
}
