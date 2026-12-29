/**
 * Meta's Graph API played in process (P5-10), until the platform is a Tech Provider with its
 * own Meta app: the requests and answers documented for Embedded Signup's onboarding, the
 * templates and sending (docs/tasks/P5-10-whatsapp.md). Codes starting `sim_` are accepted,
 * `sim_expired` is refused as an expired code would be; a token not shaped like its own is
 * refused with Graph's code 190. Used by the tests and in development, never in production.
 * @module notifications
 */
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { desc, eq, sql } from 'drizzle-orm';
import { notificationSends, whatsappTemplates } from './schema.ts';

/** What the simulator holds, for tests to read. */
export interface SimulatedMetaGraphState {
  /** The business tokens it issued. */
  readonly tokens: Set<string>;
  /** The numbers registered with Cloud API, by id, with their PIN. */
  readonly registered: Map<string, string>;
  /** The accounts the platform's app subscribed to. */
  readonly subscribed: Set<string>;
  /** The templates created or edited, by Meta's id. */
  readonly templates: Map<string, { readonly name: string; readonly language: string }>;
  /** The messages sent, with their bodies. */
  readonly messages: { readonly phoneNumberId: string; readonly body: unknown }[];
}

/** The simulator: its fetch, and what it holds. */
export interface SimulatedMetaGraph {
  readonly fetch: typeof fetch;
  readonly state: SimulatedMetaGraphState;
}

/** The number every simulated account has. */
export const SIMULATED_WHATSAPP_NUMBER = '+962 79 000 0000';

/**
 * Derives the simulated Meta app's secrets from the platform's secret, so the API and a test
 * agree on them without another setting.
 *
 * @param authSecret - The platform's `AUTH_SECRET`.
 * @returns The app's secret (signs webhooks) and the webhook's verify token.
 */
export function createSimulatedMetaSecrets(authSecret: string): {
  readonly appSecret: string;
  readonly verifyToken: string;
} {
  const createSecret = (purpose: string) =>
    createHmac('sha256', authSecret).update(`whatsapp-simulator:${purpose}`).digest('hex');
  return { appSecret: createSecret('app-secret'), verifyToken: createSecret('verify-token') };
}

/**
 * Builds a JSON answer.
 *
 * @param body - The body.
 * @param status - The HTTP status.
 * @returns The response.
 */
function buildAnswer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Builds Graph's error answer.
 *
 * @param code - Graph's error code.
 * @param status - The HTTP status.
 * @returns The response.
 */
function refuse(code: number, status: number): Response {
  return buildAnswer({ error: { code, message: 'Simulated Graph error' } }, status);
}

/**
 * Builds a simulated id of Meta's length (15 digits; `randomInt`'s range stays under 2^48).
 *
 * @returns The id.
 */
export function generateSimulatedMetaId(): string {
  return `${String(randomInt(100_000, 1_000_000))}${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/**
 * Creates the simulated Graph API.
 *
 * @returns Its fetch, and what it holds.
 */
export function createSimulatedMetaGraph(): SimulatedMetaGraph {
  const state: SimulatedMetaGraphState = {
    tokens: new Set(),
    registered: new Map(),
    subscribed: new Set(),
    templates: new Map(),
    messages: [],
  };
  const handle = (input: string | URL | Request, init?: RequestInit): Response => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    // `/v26.0/<id>/<edge>`: the version goes, the rest is the path.
    const [, , id = '', edge = ''] = url.pathname.split('/');
    const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /u, '') ?? '';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (id === 'oauth' && edge === 'access_token') {
      const code = url.searchParams.get('code') ?? '';
      if (!code.startsWith('sim_') || code === 'sim_expired') return refuse(100, 400);
      const issued = `EAAsim${randomUUID().replaceAll('-', '')}`;
      state.tokens.add(issued);
      return buildAnswer({ access_token: issued, token_type: 'bearer' });
    }
    // Any token it could have issued is accepted, so a restart keeps stores connected.
    if (!token.startsWith('EAAsim')) return refuse(190, 401);
    if (method === 'GET' && edge === '') {
      return buildAnswer({
        id,
        display_phone_number: SIMULATED_WHATSAPP_NUMBER,
        verified_name: 'Simulated store',
      });
    }
    if (method === 'POST' && edge === 'register') {
      const pin = (body as { pin?: unknown } | undefined)?.pin;
      if (typeof pin !== 'string' || !/^\d{6}$/u.test(pin)) return refuse(100, 400);
      state.registered.set(id, pin);
      return buildAnswer({ success: true });
    }
    if (edge === 'subscribed_apps') {
      if (method === 'DELETE') state.subscribed.delete(id);
      else state.subscribed.add(id);
      return buildAnswer({ success: true });
    }
    if (method === 'POST' && edge === 'message_templates') {
      const template = body as { name?: unknown; language?: unknown; category?: unknown };
      const templateId = generateSimulatedMetaId();
      state.templates.set(templateId, {
        name: String(template.name),
        language: String(template.language),
      });
      return buildAnswer({ id: templateId, status: 'PENDING', category: template.category });
    }
    if (method === 'POST' && edge === 'messages') {
      state.messages.push({ phoneNumberId: id, body });
      return buildAnswer({ messages: [{ id: `wamid.sim${randomUUID().replaceAll('-', '')}` }] });
    }
    if (method === 'POST' && edge === '' && state.templates.has(id)) {
      return buildAnswer({ success: true });
    }
    return refuse(100, 400);
  };
  return {
    fetch: (input, init) => Promise.resolve(handle(input, init)),
    state,
  };
}

/** What the simulator is asked to report, as Meta would. */
export interface SimulatedWhatsappEvents {
  /** The store's WhatsApp account. */
  readonly account: string;
  /** Meta's review of every template submitted there: `APPROVED`, `REJECTED`, `PAUSED`… */
  readonly templates?: string | undefined;
  /**
   * Message statuses, by the message's id; `latest` stands for the store's latest WhatsApp
   * message (the local channel's ids never leave the platform, so tests cannot know them).
   */
  readonly statuses?: readonly { readonly id: string; readonly status: string }[] | undefined;
}

/** The id that stands for the store's latest WhatsApp message. */
export const SIMULATED_LATEST_MESSAGE = 'latest';

/**
 * Builds the body Meta would send for the events asked: one `message_template_status_update`
 * per template the store submitted, and a `messages` change with the statuses.
 *
 * @param database - The database client.
 * @param events - The account and what happened.
 * @returns The webhook's body (to sign and send to the platform's address).
 */
export async function buildSimulatedWhatsappWebhook(
  database: DatabaseClient,
  events: SimulatedWhatsappEvents,
): Promise<string> {
  const changes: unknown[] = [];
  const [found] = await database.db.execute<{ store_id: string | null }>(
    sql`select find_whatsapp_store(${events.account}) as store_id`,
  );
  const storeId = found?.store_id ?? null;
  if (events.templates) {
    const rows = storeId
      ? await runInTenantContext(database, { storeId }, (tx) =>
          tx.select({ id: whatsappTemplates.metaTemplateId }).from(whatsappTemplates),
        )
      : [];
    for (const row of rows) {
      if (!row.id) continue;
      changes.push({
        field: 'message_template_status_update',
        value: { event: events.templates, message_template_id: row.id, reason: 'NONE' },
      });
    }
  }
  if (events.statuses?.length) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const [latest] =
      storeId && events.statuses.some((status) => status.id === SIMULATED_LATEST_MESSAGE)
        ? await runInTenantContext(database, { storeId }, (tx) =>
            tx
              .select({ id: notificationSends.providerMessageId })
              .from(notificationSends)
              .where(eq(notificationSends.channel, 'whatsapp'))
              .orderBy(desc(notificationSends.createdAt), desc(notificationSends.id))
              .limit(1),
          )
        : [];
    changes.push({
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        statuses: events.statuses.map((status) => ({
          ...status,
          id: status.id === SIMULATED_LATEST_MESSAGE ? (latest?.id ?? status.id) : status.id,
          timestamp,
        })),
      },
    });
  }
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: events.account, changes }],
  });
}
