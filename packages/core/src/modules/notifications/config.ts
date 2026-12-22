/**
 * The notifications' configuration (P4-02b): which provider each channel uses. Locally and in
 * tests WhatsApp and SMS go to Mailpit; Meta's Cloud API takes over when its keys are set.
 * The SMS provider is chosen later (owner's decision, P4-02 §6).
 * @module notifications
 */
import { loadConfig } from '@zkzok/config';
import { z } from 'zod';
import type { Mailer } from '../mail/index.ts';
import {
  createEmailChannel,
  createLocalMessageChannel,
  type NotificationChannel,
} from './channels.ts';
import { createMetaWhatsappChannel } from './meta-whatsapp.ts';

/** The notifications' settings, from the environment. */
const NOTIFICATIONS_ENV = z.object({
  WHATSAPP_PROVIDER: z.enum(['local', 'meta']).default('local'),
  /** The Graph API version (e.g. `v26.0`); kept in the environment so an upgrade is a setting. */
  WHATSAPP_API_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/u)
    .optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/u).optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(20).optional(),
  SMS_PROVIDER: z.enum(['local']).default('local'),
});

/** The parsed settings. */
export type NotificationsConfig = z.infer<typeof NOTIFICATIONS_ENV>;

/**
 * Reads the notifications' settings; Meta needs its version, phone number id and token.
 *
 * @param environment - Usually `process.env`.
 * @returns The settings.
 * @throws ConfigError when they are invalid or Meta's are incomplete.
 */
export function readNotificationsConfig(
  environment: Readonly<Record<string, string | undefined>>,
): NotificationsConfig {
  return loadConfig(
    NOTIFICATIONS_ENV.refine(
      (config) =>
        config.WHATSAPP_PROVIDER !== 'meta' ||
        Boolean(
          config.WHATSAPP_API_VERSION &&
          config.WHATSAPP_PHONE_NUMBER_ID &&
          config.WHATSAPP_ACCESS_TOKEN,
        ),
      {
        error:
          'WHATSAPP_PROVIDER=meta needs WHATSAPP_API_VERSION, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN',
        path: ['WHATSAPP_PROVIDER'],
      },
    ),
    environment,
  );
}

/**
 * Builds the channels the settings choose: WhatsApp, SMS and email.
 *
 * @param config - From `readNotificationsConfig`.
 * @param mailer - The platform's mailer (email, and the local inbox).
 * @returns The channels, for `sendNotification`.
 */
export function createNotificationChannels(
  config: NotificationsConfig,
  mailer: Mailer,
): NotificationChannel[] {
  const whatsapp =
    config.WHATSAPP_PROVIDER === 'meta'
      ? createMetaWhatsappChannel({
          apiVersion: config.WHATSAPP_API_VERSION ?? '',
          phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID ?? '',
          accessToken: config.WHATSAPP_ACCESS_TOKEN ?? '',
        })
      : createLocalMessageChannel(mailer, 'whatsapp');
  return [whatsapp, createLocalMessageChannel(mailer, 'sms'), createEmailChannel(mailer)];
}
