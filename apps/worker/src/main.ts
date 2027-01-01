/**
 * Worker entry point (P2-09, ADR-0019): `pnpm --filter @zkzok/worker dev` or `start`. Runs
 * the background workflows on the Temporal task queue until SIGTERM/SIGINT, then finishes
 * the activities in progress and closes its clients.
 * @module worker
 */
import { loadConfig } from '@zkzok/config';
import { readTemporalConfig } from '@zkzok/core/jobs';
import { createCartRecoveryKey, startCartReminderChecker } from '@zkzok/core/cart';
import { createImgproxyUrlBuilder, createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import { readDomainsConfig, startDomainChecker } from '@zkzok/core/domains';
import {
  disableOutboxConsumersExcept,
  startOutboxDispatcher,
  type OutboxConsumer,
} from '@zkzok/core/events';
import { startStorefrontCachePublisher } from '@zkzok/core/online-store';
import {
  createSearchEngine,
  ensureProductIndex,
  readSearchConfig,
  startProductIndexer,
  type ProductIndexer,
} from '@zkzok/core/search';
import {
  createBillingEmailConsumer,
  createSimulatedBillingGateway,
  recordBillingNotice,
  startBillingWorker,
} from '@zkzok/core/billing';
import { createSmtpMailer } from '@zkzok/core/mail';
import { createMessageConsumers } from '@zkzok/core/messages';
import {
  createNotificationChannels,
  createWhatsappSetup,
  readNotificationsConfig,
} from '@zkzok/core/notifications';
import { createOrderKeys, startOrderExpiryChecker } from '@zkzok/core/orders';
import {
  createPaymentConsumers,
  createPaymentSimulatorKeys,
  createSimulatedPaymentRegistry,
} from '@zkzok/core/payments';
import { readFieldCipherConfig } from '@zkzok/core/field-cipher';
import { createFirstPartyPaymentRegistry, createStripeBillingGateway } from '@zkzok/payment-apps';
import { createJobWorker } from '@zkzok/core/worker';
import { POSTGRES_URL, closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { z } from 'zod';

/**
 * Starts the worker: reads the configuration, opens the database, connects to Temporal, starts
 * the storefront cache publisher (P3-07), the domain checks (P3-08a), the event dispatcher
 * (P4-02a) with the store's messages and alerts (P4-09), the cancellation of orders whose
 * time ran out (P4-06) and the cart reminders (P4-10), and runs until a stop signal.
 *
 * @param environment - Usually `process.env`.
 * @returns Resolves once the worker has stopped and its clients are closed.
 * @throws ConfigError when the configuration is invalid.
 * @see createJobWorker - the worker.
 * @see startStorefrontCachePublisher - the page-cache versions and hosts.
 * @see startDomainChecker - the pending domains.
 * @see startOutboxDispatcher - the events' consumers.
 * @see startOrderExpiryChecker - the orders whose time ran out.
 * @see startCartReminderChecker - the checkouts due their reminder.
 */
export async function startJobWorker(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const config = loadConfig(
    z.object({
      DATABASE_URL: POSTGRES_URL,
      STOREFRONT_ORIGIN: z.url().optional(),
      STOREFRONT_CACHE_TOKEN: z.string().min(32).optional(),
      // The store's messages (P4-09): the mailer, the admin's address, and the tracking key.
      SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
      MAIL_FROM: z.string().min(3).default('zkzok <no-reply@zkzok.local>'),
      APP_URL: z.url({ protocol: /^https?$/ }).optional(),
      AUTH_SECRET: z.string().min(32).optional(),
      // Refunds through the payment apps (P5-05): the simulator plays them, as in the API.
      PAYMENT_SIMULATOR: z.stringbool().default(false),
      PAYMENT_SIMULATOR_API_URL: z.url().default('http://127.0.0.1:3000/payment-simulator'),
      PAYMENT_SIMULATOR_URL: z.url().default('http://127.0.0.1:3000/payment-simulator'),
      // The stores' own keys for the payment apps (P5-06) are opened with the field cipher.
      FIELD_ENCRYPTION_KEY: z.string().optional(),
      PAYMENT_WEBHOOK_ORIGIN: z.url().default('http://127.0.0.1:3000'),
      // Subscriptions (P5-12): the simulator's page where a test card is saved, and the
      // platform's own Stripe key, which takes over from the simulator when set.
      BILLING_SIMULATOR_URL: z.url().default('http://localhost:4320/api/billing-simulator'),
      STRIPE_BILLING_SECRET_KEY: z
        .string()
        .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/u)
        .optional(),
    }),
    environment,
  );
  const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'worker' });
  const domains = readDomainsConfig(environment);
  const mediaConfig = readMediaConfig(environment);
  const storage = createS3MediaStorage(mediaConfig.storage);
  const { worker, connection } = await createJobWorker(readTemporalConfig(environment), {
    database,
    storage,
  });
  // New page-cache versions for the stores that changed (P3-07, ADR-0025).
  const publisher =
    config.STOREFRONT_ORIGIN && config.STOREFRONT_CACHE_TOKEN
      ? await startStorefrontCachePublisher(database, {
          origin: config.STOREFRONT_ORIGIN,
          token: config.STOREFRONT_CACHE_TOKEN,
          buildFreeHost: domains.buildFreeHost,
        })
      : null;
  if (!publisher)
    console.warn(
      'STOREFRONT_ORIGIN or STOREFRONT_CACHE_TOKEN is not set: store pages are not refreshed when they change.',
    );
  // The product index follows the products (P5-11, ADR-0034): set up on start, then fed by
  // the database's changes. Without the engine, search stays in the database.
  const searchConfig = readSearchConfig(environment);
  let indexer: ProductIndexer | null = null;
  if (searchConfig) {
    const engine = createSearchEngine(searchConfig);
    await ensureProductIndex(engine);
    indexer = await startProductIndexer(database, engine);
  } else {
    console.warn('MEILI_URL is not set: product search stays in the database.');
  }
  // Subscriptions renewed, charged and followed up every five minutes (P5-12, ADR-0035): the
  // platform's Stripe account with its key, else the simulator while PAYMENT_SIMULATOR is on.
  // The owner's notices go to the outbox with each change; `billing-emails` sends them.
  const billingGateway = config.STRIPE_BILLING_SECRET_KEY
    ? createStripeBillingGateway({
        secretKey: config.STRIPE_BILLING_SECRET_KEY,
        webhookSecret: null,
      })
    : config.PAYMENT_SIMULATOR && config.AUTH_SECRET
      ? createSimulatedBillingGateway({
          secret: config.AUTH_SECRET,
          pageUrl: config.BILLING_SIMULATOR_URL,
        })
      : null;
  const billing = billingGateway
    ? await startBillingWorker(database, billingGateway, recordBillingNotice)
    : null;
  if (!billing) console.warn('No billing gateway: subscriptions are not charged.');
  // Pending domains are checked every few minutes (P3-08a, ADR-0026).
  const stopDomainChecks = startDomainChecker({ database, ...domains });
  // Orders never confirmed or paid in time are cancelled every minute (P4-06).
  const stopOrderExpiry = startOrderExpiryChecker(database, (message) => {
    console.error(message);
  });
  // Checkouts left with a contact get their one reminder after the store's delay (P4-10).
  const stopCartReminders = startCartReminderChecker(database, (message) => {
    console.error(message);
  });
  // The events' consumers (P4-02a, ADR-0028): the store's messages and alerts (P4-09), and
  // the cart reminders (P4-10).
  const mailer = config.SMTP_URL
    ? createSmtpMailer({ url: config.SMTP_URL, from: config.MAIL_FROM })
    : null;
  const consumers: OutboxConsumer[] =
    mailer && config.APP_URL && config.AUTH_SECRET
      ? createMessageConsumers({
          database,
          // The stores' own WhatsApp numbers send their messages when connected (P5-10).
          channels: createNotificationChannels(
            readNotificationsConfig(environment),
            mailer,
            config.FIELD_ENCRYPTION_KEY
              ? {
                  database,
                  cipher: readFieldCipherConfig(environment),
                  whatsapp: createWhatsappSetup(
                    readNotificationsConfig(environment),
                    config.AUTH_SECRET,
                  ),
                }
              : undefined,
          ),
          trackingKey: createOrderKeys(config.AUTH_SECRET).trackingKey,
          recoveryKey: createCartRecoveryKey(config.AUTH_SECRET),
          urls: createImgproxyUrlBuilder(mediaConfig.imgproxy),
          buildStorefrontUrl: domains.buildStorefrontUrl,
          adminUrl: config.APP_URL,
          platformFrom: config.MAIL_FROM,
        })
      : [];
  // The owner's billing emails (P5-12): receipts and reminders, in the store's language.
  if (mailer && config.APP_URL) {
    consumers.push(createBillingEmailConsumer({ database, mailer, adminUrl: config.APP_URL }));
  }
  if (consumers.length === 0)
    console.warn(
      'SMTP_URL, APP_URL or AUTH_SECRET is not set: the stores send no order messages or alerts.',
    );
  // Refunds sent to the payment apps, and payments that came after their order ended (P5-05),
  // with each store's own keys (P5-06): the simulator plays the apps while PAYMENT_SIMULATOR is on.
  if (config.FIELD_ENCRYPTION_KEY) {
    const simulated = config.PAYMENT_SIMULATOR && config.AUTH_SECRET;
    consumers.push(
      ...createPaymentConsumers({
        database,
        cipher: readFieldCipherConfig(environment),
        webhookBaseUrl: config.PAYMENT_WEBHOOK_ORIGIN,
        apps: simulated
          ? createSimulatedPaymentRegistry({
              apiUrl: config.PAYMENT_SIMULATOR_API_URL,
              publicUrl: config.PAYMENT_SIMULATOR_URL,
              ...createPaymentSimulatorKeys(simulated),
            })
          : createFirstPartyPaymentRegistry(),
      }),
    );
  }
  await disableOutboxConsumersExcept(
    database,
    consumers.map((consumer) => consumer.name),
  );
  const dispatcher = await startOutboxDispatcher(database, consumers);
  const stop = (): void => {
    worker.shutdown();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await worker.run();
  } finally {
    await publisher?.stop();
    await indexer?.stop();
    await billing?.stop();
    await dispatcher.stop();
    await stopDomainChecks();
    await stopOrderExpiry();
    await stopCartReminders();
    mailer?.close();
    await Promise.allSettled([connection.close(), closeDatabaseClient(database)]);
  }
}

if (import.meta.main) await startJobWorker(process.env);
