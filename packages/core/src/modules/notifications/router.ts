/**
 * The notification router (P4-02b): one call sends a message to a person on the first of the
 * requested channels that delivers (WhatsApp, then SMS, then email, as the caller orders
 * them), logs each attempt masked, and refuses a recipient asked too often.
 * @module notifications
 */
import type { MailSender } from '../mail/index.ts';
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  NotificationSendError,
  type NotificationChannel,
  type NotificationMessage,
  type WhatsappTemplateMessage,
} from './channels.ts';
import {
  hashNotificationRecipient,
  maskEmailAddress,
  maskPhoneNumber,
  normalizePhoneNumber,
  type NotificationChannelName,
  type NotificationPurpose,
} from './rules.ts';

/** What the router needs: the database (for the log and limits) and the channels it has. */
export interface NotificationRouterDeps {
  readonly client: DatabaseClient;
  readonly channels: readonly NotificationChannel[];
}

/** A notification to one person. */
export interface NotificationRequest {
  readonly storeId: string;
  readonly purpose: NotificationPurpose;
  /** Where the person can be reached; a channel without an address is skipped. */
  readonly recipient: { readonly phone?: string; readonly email?: string };
  /** The channels to try, in order. */
  readonly channels: readonly NotificationChannelName[];
  readonly message: {
    readonly locale: 'ar' | 'en';
    readonly text: string;
    readonly subject?: string;
    readonly html?: string;
    readonly whatsappTemplate?: WhatsappTemplateMessage;
    readonly from?: MailSender | undefined;
    readonly replyTo?: string | undefined;
  };
  /** At most this many sent messages of this purpose to this person, per store and window. */
  readonly limit?: { readonly count: number; readonly minutes: number };
}

/** Where the message went. */
export interface NotificationResult {
  readonly channel: NotificationChannelName;
  readonly providerMessageId: string;
}

/** A recipient asked too often for this purpose: nothing was sent. */
export class NotificationLimitError extends Error {
  /** Builds the error. */
  constructor() {
    super('notification limit reached');
    this.name = 'NotificationLimitError';
  }
}

/** By default: five messages of a purpose to a person per store and hour. */
const DEFAULT_LIMIT = { count: 5, minutes: 60 } as const;

/** One log row. */
interface NotificationSendRecord {
  readonly purpose: NotificationPurpose;
  readonly channel: NotificationChannelName;
  readonly recipientHash: string;
  readonly recipientMask: string;
  readonly status: 'sent' | 'failed' | 'limited';
  readonly providerMessageId?: string;
  readonly errorCode?: string;
}

/**
 * Writes one attempt to the store's send log.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param record - The attempt.
 * @returns Nothing.
 */
async function recordNotificationSend(
  client: DatabaseClient,
  storeId: string,
  record: NotificationSendRecord,
): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx.execute(
      sql`select record_notification_send(${storeId}::uuid, ${record.purpose}, ${record.channel}, ${record.recipientHash}, ${record.recipientMask}, ${record.status}, ${record.providerMessageId ?? null}, ${record.errorCode ?? null})`,
    ),
  );
}

/**
 * Reads a channel's address for the request: the phone in E.164 for WhatsApp and SMS, the
 * email for email.
 *
 * @param request - The notification.
 * @param channel - The channel.
 * @returns The address and its mask, or `null` when the person has none there.
 */
function readChannelAddress(
  request: NotificationRequest,
  channel: NotificationChannelName,
): { readonly to: string; readonly mask: string } | null {
  if (channel === 'email') {
    const email = request.recipient.email?.trim();
    return email ? { to: email, mask: maskEmailAddress(email) } : null;
  }
  const phone = request.recipient.phone ? normalizePhoneNumber(request.recipient.phone) : null;
  return phone ? { to: phone, mask: maskPhoneNumber(phone) } : null;
}

/**
 * Sends a notification on the first requested channel that delivers. Every attempt, failed
 * or not, is logged masked; the message itself is never stored.
 *
 * @param deps - Database and channels.
 * @param request - Store, purpose, recipient, channels in order, message and limit.
 * @returns The channel that delivered, and the provider's id.
 * @throws NotificationLimitError when the person was sent this purpose too often.
 * @throws NotificationSendError when no channel delivered (`permanent` when none could).
 */
export async function sendNotification(
  deps: NotificationRouterDeps,
  request: NotificationRequest,
): Promise<NotificationResult> {
  const primary = readChannelAddress(request, 'sms') ?? readChannelAddress(request, 'email');
  if (!primary) throw new NotificationSendError('no_address', true);
  const recipientHash = hashNotificationRecipient(primary.to);
  const limit = request.limit ?? DEFAULT_LIMIT;
  const [counted] = await runInTenantContext(deps.client, { storeId: request.storeId }, (tx) =>
    tx.execute<{ sent: number }>(
      sql`select count_recent_notification_sends(${request.storeId}::uuid, ${recipientHash}, ${request.purpose}, ${limit.minutes}) as sent`,
    ),
  );
  if ((counted?.sent ?? 0) >= limit.count) {
    await recordNotificationSend(deps.client, request.storeId, {
      purpose: request.purpose,
      channel: request.channels[0] ?? 'sms',
      recipientHash,
      recipientMask: primary.mask,
      status: 'limited',
    });
    throw new NotificationLimitError();
  }
  let lastError = new NotificationSendError('no_channel', true);
  let allPermanent = true;
  for (const name of request.channels) {
    const channel = deps.channels.find((candidate) => candidate.name === name);
    const address = readChannelAddress(request, name);
    if (!channel || !address) continue;
    const message: NotificationMessage = {
      ...request.message,
      to: address.to,
      storeId: request.storeId,
      purpose: request.purpose,
    };
    try {
      const sent = await channel.send(message);
      await recordNotificationSend(deps.client, request.storeId, {
        purpose: request.purpose,
        channel: name,
        recipientHash,
        recipientMask: address.mask,
        status: 'sent',
        providerMessageId: sent.providerMessageId,
      });
      return { channel: name, providerMessageId: sent.providerMessageId };
    } catch (error) {
      lastError =
        error instanceof NotificationSendError
          ? error
          : new NotificationSendError('channel_error', false);
      allPermanent &&= lastError.permanent;
      await recordNotificationSend(deps.client, request.storeId, {
        purpose: request.purpose,
        channel: name,
        recipientHash,
        recipientMask: address.mask,
        status: 'failed',
        errorCode: lastError.code,
      });
    }
  }
  throw new NotificationSendError(lastError.code, allPermanent);
}

/** A log row as the store's people read it. */
export interface NotificationSendEntry {
  readonly channel: NotificationChannelName;
  readonly purpose: NotificationPurpose;
  readonly recipientMask: string;
  readonly status: 'sent' | 'failed' | 'limited';
  readonly errorCode: string | null;
  readonly createdAt: Date;
}

/**
 * Lists a store's latest sends (at most 100), newest first.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns Its log.
 */
export async function listNotificationSends(
  client: DatabaseClient,
  storeId: string,
): Promise<NotificationSendEntry[]> {
  const rows = await runInTenantContext(client, { storeId }, (tx) =>
    tx.execute<{
      channel: NotificationChannelName;
      purpose: NotificationPurpose;
      recipient_mask: string;
      status: NotificationSendEntry['status'];
      error_code: string | null;
      created_at: string | Date;
    }>(
      sql`select channel, purpose, recipient_mask, status, error_code, created_at from notification_sends where store_id = ${storeId}::uuid order by id desc limit 100`,
    ),
  );
  return rows.map((row) => ({
    channel: row.channel,
    purpose: row.purpose,
    recipientMask: row.recipient_mask,
    status: row.status,
    errorCode: row.error_code,
    createdAt: new Date(row.created_at),
  }));
}
