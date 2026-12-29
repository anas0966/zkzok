/**
 * Meta's WhatsApp webhooks (P5-10, ADR-0033): one address for the platform's Meta app. The
 * setup check (`hub.challenge`) answers Meta's verify token; every event is signed with the
 * app's secret (`X-Hub-Signature-256`) and checked before its body is read. Events carry the
 * store's WhatsApp account, which finds the store; message statuses carry the message's id,
 * which finds the send, whichever number sent it.
 * @module notifications
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { recordAppConnectionEvent } from '../apps/index.ts';
import { applyWhatsappTemplateStatus } from './whatsapp-templates.ts';

/** The header Meta signs with. */
export const META_SIGNATURE_HEADER = 'x-hub-signature-256';

/** What one webhook changed. */
export interface WhatsappWebhookResult {
  /** Sends whose delivery status moved. */
  readonly deliveries: number;
  /** Templates whose review status changed. */
  readonly templates: number;
}

/**
 * Signs a body as Meta does: `sha256=<hex HMAC-SHA256 of the body with the app's secret>`.
 *
 * @param appSecret - The Meta app's secret.
 * @param body - The raw body.
 * @returns The header's value.
 */
export function signMetaWebhookBody(appSecret: string, body: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

/**
 * Checks Meta's signature over the raw body, in constant time.
 *
 * @param appSecret - The Meta app's secret.
 * @param signature - The `X-Hub-Signature-256` header, if any.
 * @param body - The raw body, as received.
 * @returns True when Meta signed this body.
 */
export function verifyMetaWebhookSignature(
  appSecret: string,
  signature: string | null,
  body: string,
): boolean {
  if (!appSecret || !signature) return false;
  const expected = Buffer.from(signMetaWebhookBody(appSecret, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Answers Meta's setup check of the webhook address.
 *
 * @param verifyToken - The token set on the Meta app (`WHATSAPP_VERIFY_TOKEN`).
 * @param query - The request's `hub.mode`, `hub.verify_token` and `hub.challenge`.
 * @returns The challenge to send back, or `null` when the check is not Meta's.
 */
export function readMetaWebhookChallenge(
  verifyToken: string,
  query: Readonly<Record<string, unknown>>,
): string | null {
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (
    !verifyToken ||
    query['hub.mode'] !== 'subscribe' ||
    typeof token !== 'string' ||
    typeof challenge !== 'string'
  ) {
    return null;
  }
  const expected = Buffer.from(verifyToken);
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given) ? challenge : null;
}

/** One change of a webhook entry, as Meta sends it. */
interface MetaChange {
  readonly field?: unknown;
  readonly value?: {
    readonly statuses?: readonly {
      readonly id?: unknown;
      readonly status?: unknown;
      readonly timestamp?: unknown;
      readonly errors?: readonly { readonly code?: unknown }[];
    }[];
    readonly message_template_id?: unknown;
    readonly event?: unknown;
    readonly reason?: unknown;
  };
}

/** A webhook's body. */
interface MetaWebhookBody {
  readonly object?: unknown;
  readonly entry?: readonly { readonly id?: unknown; readonly changes?: readonly MetaChange[] }[];
}

/**
 * Records one message status: `delivered`, `read` or `failed` move the send forward; `sent`
 * changes nothing (the send is already recorded as sent).
 *
 * @param database - The database client.
 * @param status - Meta's status entry.
 * @returns Whether a send moved.
 */
async function recordWhatsappDelivery(
  database: DatabaseClient,
  status: NonNullable<NonNullable<MetaChange['value']>['statuses']>[number],
): Promise<boolean> {
  if (typeof status.id !== 'string' || typeof status.status !== 'string') return false;
  const seconds = Number(status.timestamp);
  const at = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
  const code = status.errors?.[0]?.code;
  const failure =
    typeof code === 'number' || typeof code === 'string' ? `whatsapp_${String(code)}` : null;
  const [row] = await database.db.execute<{ changed: number }>(
    sql`select record_whatsapp_delivery(${status.id}, ${status.status}, ${failure}, ${at.toISOString()}::timestamptz) as changed`,
  );
  return (row?.changed ?? 0) > 0;
}

/**
 * Applies a template's new review status in the store that connected the account.
 *
 * @param database - The database client.
 * @param account - The WhatsApp account's id (the entry's id).
 * @param value - The change's value.
 * @returns Whether a template changed.
 */
async function recordWhatsappTemplateUpdate(
  database: DatabaseClient,
  account: string,
  value: NonNullable<MetaChange['value']>,
): Promise<boolean> {
  const templateId = value.message_template_id;
  if (typeof templateId !== 'string' && typeof templateId !== 'number') return false;
  const [found] = await database.db.execute<{ store_id: string | null }>(
    sql`select find_whatsapp_store(${account}) as store_id`,
  );
  const storeId = found?.store_id;
  if (!storeId) return false;
  return runInTenantContext(database, { storeId }, async (tx) => {
    const changed = await applyWhatsappTemplateStatus(
      tx,
      String(templateId),
      value.event,
      value.reason,
    );
    await recordAppConnectionEvent(tx, 'whatsapp', 'message_template_status_update');
    return changed;
  });
}

/**
 * Handles one webhook from Meta, its signature already checked: message statuses and
 * template reviews. Anything else (an account Meta knows and no store connected, a field the
 * platform does not use) is left alone, so Meta does not retry it.
 *
 * @param database - The database client.
 * @param body - The raw body.
 * @returns What changed.
 * @see verifyMetaWebhookSignature - before this.
 */
export async function handleWhatsappWebhook(
  database: DatabaseClient,
  body: string,
): Promise<WhatsappWebhookResult> {
  let parsed: MetaWebhookBody;
  try {
    parsed = JSON.parse(body) as MetaWebhookBody;
  } catch {
    return { deliveries: 0, templates: 0 };
  }
  let deliveries = 0;
  let templates = 0;
  if (parsed.object !== 'whatsapp_business_account') return { deliveries, templates };
  for (const entry of parsed.entry ?? []) {
    const account = typeof entry.id === 'string' ? entry.id : null;
    for (const change of entry.changes ?? []) {
      if (!change.value) continue;
      if (change.field === 'messages') {
        for (const status of change.value.statuses ?? []) {
          if (await recordWhatsappDelivery(database, status)) deliveries += 1;
        }
      } else if (change.field === 'message_template_status_update' && account) {
        if (await recordWhatsappTemplateUpdate(database, account, change.value)) templates += 1;
      }
    }
  }
  return { deliveries, templates };
}
