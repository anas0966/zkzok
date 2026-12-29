/**
 * The notifications' configuration (P4-02b): which provider each channel uses. Locally and in
 * tests WhatsApp and SMS go to Mailpit; Meta's Cloud API takes over when its keys are set.
 * The SMS provider is chosen later (owner's decision, P4-02 §6). The stores' own WhatsApp
 * numbers (P5-10) need the platform's Meta app; locally the simulated Graph stands in.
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
import { createSimulatedMetaGraph, createSimulatedMetaSecrets } from './simulated-meta-graph.ts';
import { createWhatsappConnector, type WhatsappSetup } from './whatsapp-connector.ts';
import { createStoreWhatsappChannel, type StoreWhatsappNumbers } from './whatsapp-numbers.ts';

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
  /** The platform's Meta app (P5-10): its id, secret and Embedded Signup's configuration. */
  WHATSAPP_APP_ID: z.string().regex(/^\d+$/u).optional(),
  WHATSAPP_APP_SECRET: z.string().min(16).optional(),
  WHATSAPP_SIGNUP_CONFIG_ID: z.string().regex(/^\d+$/u).optional(),
  /** The token Meta's webhook setup check must send. */
  WHATSAPP_VERIFY_TOKEN: z.string().min(16).optional(),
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
 * @param stores - With the database, cipher and WhatsApp setup, the stores' own numbers send
 *   their messages (P5-10); without, the platform's number sends everything it may.
 * @returns The channels, for `sendNotification`.
 */
export function createNotificationChannels(
  config: NotificationsConfig,
  mailer: Mailer,
  stores?: Pick<StoreWhatsappNumbers, 'database' | 'cipher'> & { readonly whatsapp: WhatsappSetup },
): NotificationChannel[] {
  const platform =
    config.WHATSAPP_PROVIDER === 'meta'
      ? createMetaWhatsappChannel({
          apiVersion: config.WHATSAPP_API_VERSION ?? '',
          phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID ?? '',
          accessToken: config.WHATSAPP_ACCESS_TOKEN ?? '',
        })
      : createLocalMessageChannel(mailer, 'whatsapp');
  // The stores' own numbers send their messages when they can (P5-10).
  const whatsapp = stores?.whatsapp.connector
    ? createStoreWhatsappChannel(platform, {
        database: stores.database,
        cipher: stores.cipher,
        buildStoreChannel: (number) =>
          config.WHATSAPP_PROVIDER === 'meta'
            ? createMetaWhatsappChannel({
                apiVersion: stores.whatsapp.graph.apiVersion,
                phoneNumberId: number.phoneNumberId,
                accessToken: number.businessToken,
                ...(stores.whatsapp.graph.graphUrl
                  ? { graphUrl: stores.whatsapp.graph.graphUrl }
                  : {}),
              })
            : createLocalMessageChannel(mailer, 'whatsapp', number.displayPhoneNumber),
      })
    : platform;
  return [whatsapp, createLocalMessageChannel(mailer, 'sms'), createEmailChannel(mailer)];
}

/** Graph's version when none is set: the one P4-02b was read against. */
const DEFAULT_GRAPH_VERSION = 'v26.0';

/** No stores' own numbers: without the platform's Meta app, and in tests that need none. */
export const DISABLED_WHATSAPP_SETUP: WhatsappSetup = {
  connector: null,
  graph: { apiVersion: DEFAULT_GRAPH_VERSION },
  appSecret: '',
  verifyToken: '',
  signup: null,
};

/**
 * Builds the stores' WhatsApp setup: Meta's app when its id, secret and signup configuration
 * are set; the simulated Graph while WhatsApp is local; nothing otherwise.
 *
 * @param config - From `readNotificationsConfig`.
 * @param authSecret - The platform's secret, from which the simulator's secrets come.
 * @returns The setup.
 * @see createWhatsappConnector - the connector.
 */
export function createWhatsappSetup(
  config: NotificationsConfig,
  authSecret: string,
): WhatsappSetup {
  const apiVersion = config.WHATSAPP_API_VERSION ?? DEFAULT_GRAPH_VERSION;
  if (config.WHATSAPP_PROVIDER === 'local') {
    const simulator = createSimulatedMetaGraph();
    const secrets = createSimulatedMetaSecrets(authSecret);
    const graph = { apiVersion, fetcher: simulator.fetch };
    return {
      connector: createWhatsappConnector({ ...graph, appId: '1', appSecret: secrets.appSecret }),
      graph,
      ...secrets,
      signup: { appId: '1', configId: '1', simulated: true },
    };
  }
  const { WHATSAPP_APP_ID: appId, WHATSAPP_APP_SECRET: appSecret } = config;
  const graph = { apiVersion };
  if (!appId || !appSecret) return { ...DISABLED_WHATSAPP_SETUP, graph };
  return {
    connector: createWhatsappConnector({ ...graph, appId, appSecret }),
    graph,
    appSecret,
    verifyToken: config.WHATSAPP_VERIFY_TOKEN ?? '',
    signup: config.WHATSAPP_SIGNUP_CONFIG_ID
      ? { appId, configId: config.WHATSAPP_SIGNUP_CONFIG_ID, simulated: false }
      : null,
  };
}
