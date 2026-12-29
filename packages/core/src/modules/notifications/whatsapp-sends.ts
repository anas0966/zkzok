/**
 * The store's recent WhatsApp messages (P5-10, part 2): what was sent, to whom (masked), and
 * what Meta reported after: delivered, read, or failed. Read on the WhatsApp app's page; the
 * status comes from `record_whatsapp_delivery` (the status webhook).
 * @module notifications
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { NotificationPurpose } from './rules.ts';
import { notificationSends } from './schema.ts';
import { requireMessageSettingsAccess } from './settings.ts';

/** How many of the latest messages the page shows. */
const RECENT_WHATSAPP_SENDS = 20;

/** What Meta reported after sending; `null` until it reports. */
export const WHATSAPP_DELIVERY_STATUSES = ['delivered', 'read', 'failed'] as const;
export type WhatsappDeliveryStatus = (typeof WHATSAPP_DELIVERY_STATUSES)[number];

/** One WhatsApp message as the page shows it (never the number itself, only its mask). */
export interface WhatsappSendView {
  readonly id: string;
  readonly purpose: NotificationPurpose;
  readonly recipientMask: string;
  /** `sent` or `failed` (refused by Meta when sending); `limited` is never sent, so not shown. */
  readonly status: 'sent' | 'failed';
  readonly deliveryStatus: WhatsappDeliveryStatus | null;
  readonly sentAt: Date;
  readonly deliveryUpdatedAt: Date | null;
}

/**
 * Lists the store's latest WhatsApp messages with what Meta reported (settings: view).
 *
 * @param database - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @returns The latest messages, newest first.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`.
 * @see requireMessageSettingsAccess - the access the page needs.
 */
export async function listWhatsappSends(
  database: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<WhatsappSendView[]> {
  const context = await requireMessageSettingsAccess(database, userId, storeId, 'view');
  const rows = await runInTenantContext(database, context, (tx) =>
    tx
      .select()
      .from(notificationSends)
      .where(
        and(
          eq(notificationSends.storeId, storeId),
          eq(notificationSends.channel, 'whatsapp'),
          inArray(notificationSends.status, ['sent', 'failed']),
        ),
      )
      .orderBy(desc(notificationSends.createdAt), desc(notificationSends.id))
      .limit(RECENT_WHATSAPP_SENDS),
  );
  return rows.map((row) => ({
    id: String(row.id),
    purpose: row.purpose as NotificationPurpose,
    recipientMask: row.recipientMask,
    status: row.status as 'sent' | 'failed',
    deliveryStatus: (row.deliveryStatus as WhatsappDeliveryStatus | null) ?? null,
    sentAt: row.createdAt,
    deliveryUpdatedAt: row.deliveryUpdatedAt,
  }));
}
