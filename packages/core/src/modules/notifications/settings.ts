/**
 * The store's message settings (P4-09; screen 47): each customer message's channels and the
 * merchant's texts, each member's own store alerts, and the record that keeps a message to
 * one sending per event and recipient. Reading needs "settings: view", changing the messages
 * "settings: edit"; a member's own alerts need only access to the store.
 * @module notifications
 */
import {
  runInTenantContext,
  type DatabaseClient,
  type TenantContext,
  type TenantTransaction,
} from '@zkzok/db';
import { and, eq } from 'drizzle-orm';
import {
  hasAccess,
  resolveStoreAccess,
  resolveStoreAreaScope,
  type PermissionArea,
  type RequiredAccess,
} from '../permissions/index.ts';
import { NotificationSettingsError } from './errors.ts';
import {
  CUSTOMER_MESSAGES,
  DEFAULT_MESSAGE_CHANNELS,
  STAFF_ALERTS,
  parseMessageTexts,
  type CustomerMessage,
  type MessageTexts,
  type StaffAlert,
} from './messages.ts';
import { memberAlertPreferences, messageDeliveries, storeMessageSettings } from './schema.ts';

/** The area a member must see to receive each alert. */
export const STAFF_ALERT_AREAS: Readonly<Record<StaffAlert, PermissionArea>> = {
  newOrder: 'orders',
  lowStock: 'products',
  // The monthly order limit before verification (P5-03): who handles the verification.
  orderLimit: 'settings',
  // A dispute at a payment app (P5-07): who sees the payouts.
  disputeOpened: 'payouts',
};

/** One customer message as the settings show it. */
export interface StoreMessageSetting {
  readonly message: CustomerMessage;
  readonly emailEnabled: boolean;
  readonly whatsappEnabled: boolean;
  /** The merchant's texts per language; an absent part keeps the platform's. */
  readonly texts: { readonly ar: MessageTexts; readonly en: MessageTexts };
}

/** One store alert as a member sees it for themselves. */
export interface MemberAlertPreference {
  readonly alert: StaffAlert;
  readonly enabled: boolean;
  /** Whether their role reaches the alert's area (without it, it never reaches them). */
  readonly available: boolean;
}

/** What a message's settings change. */
export interface StoreMessageSettingInput {
  readonly emailEnabled: boolean;
  readonly whatsappEnabled: boolean;
  readonly texts?: { readonly ar?: MessageTexts; readonly en?: MessageTexts } | null;
}

type SettingRow = typeof storeMessageSettings.$inferSelect;

/**
 * Checks the person's access to the store's settings.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see resolveStoreAreaScope - the access check.
 */
export async function requireMessageSettingsAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<TenantContext> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new NotificationSettingsError(scope);
  return scope.context;
}

/**
 * Describes a message's settings: the saved row, or the platform's defaults.
 *
 * @param message - The message.
 * @param row - The saved row, if any.
 * @returns The settings.
 */
function describeMessageSetting(
  message: CustomerMessage,
  row: SettingRow | undefined,
): StoreMessageSetting {
  const channels = DEFAULT_MESSAGE_CHANNELS[message];
  return {
    message,
    emailEnabled: row?.emailEnabled ?? channels.email,
    whatsappEnabled: row?.whatsappEnabled ?? channels.whatsapp,
    texts: { ar: row?.texts.ar ?? {}, en: row?.texts.en ?? {} },
  };
}

/**
 * Reads a customer message's settings in the store's transaction (the worker's sending).
 *
 * @param tx - The store's transaction.
 * @param message - The message.
 * @returns The settings, the defaults where none were saved.
 */
export async function readStoreMessageSetting(
  tx: TenantTransaction,
  message: CustomerMessage,
): Promise<StoreMessageSetting> {
  const [row] = await tx
    .select()
    .from(storeMessageSettings)
    .where(eq(storeMessageSettings.message, message));
  return describeMessageSetting(message, row);
}

/**
 * Lists the store's customer messages with their settings (screen 47).
 *
 * @param client - The database client.
 * @param userId - Who asks (settings: view).
 * @param storeId - The store.
 * @returns The messages, in the screen's order.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function listStoreMessageSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreMessageSetting[]> {
  const context = await requireMessageSettingsAccess(client, userId, storeId, 'view');
  const rows = await runInTenantContext(client, context, (tx) =>
    tx.select().from(storeMessageSettings).where(eq(storeMessageSettings.storeId, storeId)),
  );
  return CUSTOMER_MESSAGES.map((message) =>
    describeMessageSetting(
      message,
      rows.find((row) => row.message === message),
    ),
  );
}

/**
 * Saves a customer message's channels and texts (screen 47). Texts left empty keep the
 * platform's; `texts` absent keeps the merchant's earlier ones.
 *
 * @param client - The database client.
 * @param userId - Who saves (settings: edit).
 * @param storeId - The store.
 * @param message - The message.
 * @param input - The channels, and the texts per language.
 * @returns The message's settings.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`; `VALIDATION`
 *   naming the message or the text's part (`ar.subject`).
 * @see parseMessageTexts - the texts' checks.
 */
export async function saveStoreMessageSetting(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  message: string,
  input: StoreMessageSettingInput,
): Promise<StoreMessageSetting> {
  if (!CUSTOMER_MESSAGES.includes(message as CustomerMessage)) {
    throw new NotificationSettingsError('VALIDATION', 'message');
  }
  const kind = message as CustomerMessage;
  const texts = input.texts
    ? {
        ar: parseMessageTexts(kind, 'ar', input.texts.ar ?? {}),
        en: parseMessageTexts(kind, 'en', input.texts.en ?? {}),
      }
    : null;
  const context = await requireMessageSettingsAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, context, async (tx) => {
    const values = {
      emailEnabled: input.emailEnabled,
      whatsappEnabled: input.whatsappEnabled,
      ...(texts ? { texts } : {}),
      updatedAt: new Date(),
    };
    const [row] = await tx
      .insert(storeMessageSettings)
      .values({ storeId, message: kind, ...values })
      .onConflictDoUpdate({
        target: [storeMessageSettings.storeId, storeMessageSettings.message],
        set: values,
      })
      .returning();
    return describeMessageSetting(kind, row);
  });
}

/**
 * Lists the store's alerts for the member asking: on unless they stopped it, and whether
 * their role reaches it.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @returns The alerts.
 * @throws NotificationSettingsError `NOT_FOUND` for a store they cannot see.
 */
export async function listMemberAlertPreferences(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<MemberAlertPreference[]> {
  const access = await requireMemberStoreAccess(client, userId, storeId);
  const rows = await runInTenantContext(
    client,
    { userId, accountId: access.accountId, storeId },
    (tx) =>
      tx
        .select()
        .from(memberAlertPreferences)
        .where(
          and(
            eq(memberAlertPreferences.storeId, storeId),
            eq(memberAlertPreferences.userId, userId),
          ),
        ),
  );
  return STAFF_ALERTS.map((alert) => ({
    alert,
    enabled: rows.find((row) => row.alert === alert)?.enabled ?? true,
    available: hasAccess(access.permissions[STAFF_ALERT_AREAS[alert]], 'view'),
  }));
}

/**
 * Turns one of the store's alerts on or off for the member asking.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param alert - The alert.
 * @param enabled - On or off.
 * @returns Their alerts.
 * @throws NotificationSettingsError `NOT_FOUND`; `VALIDATION` (`alert`).
 */
export async function saveMemberAlertPreference(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  alert: string,
  enabled: boolean,
): Promise<MemberAlertPreference[]> {
  if (!STAFF_ALERTS.includes(alert as StaffAlert)) {
    throw new NotificationSettingsError('VALIDATION', 'alert');
  }
  const access = await requireMemberStoreAccess(client, userId, storeId);
  await runInTenantContext(client, { userId, accountId: access.accountId, storeId }, (tx) =>
    tx
      .insert(memberAlertPreferences)
      .values({ storeId, userId, alert, enabled })
      .onConflictDoUpdate({
        target: [
          memberAlertPreferences.storeId,
          memberAlertPreferences.userId,
          memberAlertPreferences.alert,
        ],
        set: { enabled, updatedAt: new Date() },
      }),
  );
  return listMemberAlertPreferences(client, userId, storeId);
}

/**
 * Reads the person's access to a store, refusing one they cannot see.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @returns Their access.
 * @throws NotificationSettingsError `NOT_FOUND`.
 */
async function requireMemberStoreAccess(client: DatabaseClient, userId: string, storeId: string) {
  const access = /^[\da-f-]{36}$/u.test(storeId)
    ? await resolveStoreAccess(client, userId, storeId)
    : null;
  if (!access) throw new NotificationSettingsError('NOT_FOUND');
  return access;
}

/**
 * Lists the members who stopped one of the store's alerts.
 *
 * @param tx - The store's transaction.
 * @param alert - The alert.
 * @returns Their ids.
 */
export async function listAlertOptOuts(
  tx: TenantTransaction,
  alert: StaffAlert,
): Promise<Set<string>> {
  const rows = await tx
    .select({ userId: memberAlertPreferences.userId })
    .from(memberAlertPreferences)
    .where(and(eq(memberAlertPreferences.alert, alert), eq(memberAlertPreferences.enabled, false)));
  return new Set(rows.map((row) => row.userId));
}

/**
 * Takes the sending of a message for an event to a recipient, before it is sent: `false`
 * when it was taken already (the event handled again), so nothing is sent twice.
 *
 * @param tx - The store's transaction.
 * @param delivery - The store, the event, the message and the recipient's hash.
 * @param delivery.storeId - The store.
 * @param delivery.eventId - The outbox event.
 * @param delivery.message - The message or alert.
 * @param delivery.recipientHash - The recipient's hash.
 * @returns Whether this sending is the first.
 */
export async function reserveMessageDelivery(
  tx: TenantTransaction,
  delivery: {
    readonly storeId: string;
    readonly eventId: number;
    readonly message: string;
    readonly recipientHash: string;
  },
): Promise<boolean> {
  const taken = await tx
    .insert(messageDeliveries)
    .values(delivery)
    .onConflictDoNothing()
    .returning({ eventId: messageDeliveries.eventId });
  return taken.length > 0;
}
