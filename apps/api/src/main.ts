/**
 * API entry point: `pnpm --filter @zkzok/api dev` (watch) or `start`.
 * @module api
 */
import {
  addCartLine,
  applyCartReminderOptOut,
  createCartRecoveryKey,
  listCartShippingRates,
  restoreCartFromReminder,
  saveCartCheckoutContact,
  readCart,
  saveCartNote,
  updateCartLineQuantity,
} from '@zkzok/core/cart';
import { createIdentityAuth } from '@zkzok/core/identity';
import { createSmtpMailer } from '@zkzok/core/mail';
import { createImgproxyUrlBuilder, createS3MediaStorage } from '@zkzok/core/media';
import { recordUserSecurityEvent } from '@zkzok/core/audit';
import { createTemporalJobStarter, readTemporalConfig } from '@zkzok/core/jobs';
import {
  createThemePreviewKey,
  findOnlineStoreCollection,
  findOnlineStoreContentPage,
  requestStoreAccess,
  resolveStoreRedirect,
  listSitemapEntries,
  createStoreAccessKey,
  findOnlineStoreProduct,
  listOnlineStoreCollections,
  listOnlineStoreProducts,
  readOnlineStore,
} from '@zkzok/core/online-store';
import { readInvitedEmail } from '@zkzok/core/team';
import { createSimulatedIdentityVerifier } from '@zkzok/core/verification';
import { checkDatabaseConnection, closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import {
  calculateLiveShippingRates,
  type LiveRateOrder,
  type LiveRateToQuote,
} from '@zkzok/core/shipping';
import { readApiConfig } from './config.ts';
import { createApiBillingSetup } from './billing-setup.ts';
import { listBillingPlans } from '@zkzok/core/billing';
import { submitSalesRequest } from '@zkzok/core/platform';
import { createApiShippingSetup } from './shipping-setup.ts';
import { readDomainsConfig } from '@zkzok/core/domains';
import { readFieldCipherConfig } from '@zkzok/core/field-cipher';
import {
  createNotificationChannels,
  createWhatsappSetup,
  readNotificationsConfig,
} from '@zkzok/core/notifications';
import {
  calculateCheckoutQuote,
  confirmOrderWithCode,
  createOrder,
  createOrderKeys,
  listCustomerOrders,
  readCustomerOrder,
  readOrderByTrackingToken,
  requestCustomerOrderReturn,
  sendOrderConfirmationCode,
  moveOrderToCashOnDelivery,
} from '@zkzok/core/orders';
import {
  confirmCustomerSignIn,
  deleteOwnCustomerAddress,
  readCustomerSession,
  readOwnCustomer,
  revokeCustomerSession,
  saveOwnCustomerAddress,
  saveOwnCustomerDetails,
  sendCustomerSignInCode,
} from '@zkzok/core/customers';
import { readMediaConfig } from '@zkzok/core/media';
import { createProductSearch, createSearchEngine, readSearchConfig } from '@zkzok/core/search';
import { consumeRateLimit, createValkeyRateLimitStorage } from './rate-limit.ts';
import { createApiPaymentSetup } from './payment-setup.ts';
import { buildServer } from './server.ts';
import { findOrderIdByTrackingToken } from '@zkzok/core/orders';
import {
  handlePaymentWebhook,
  isStoreTakingCards,
  syncOrderPayment,
  startOrderPayment,
} from '@zkzok/core/payments';
import { checkValkeyConnection, closeValkeyClient, createValkeyClient } from './valkey.ts';

/**
 * Starts the API: reads the configuration, opens the database and Valkey clients, listens,
 * and on SIGTERM/SIGINT stops accepting requests, finishes running ones and closes clients.
 *
 * @param environment - Usually `process.env`.
 * @returns Resolves once listening.
 * @throws ConfigError when the configuration is invalid.
 * @see buildServer - the server.
 */
export async function startApiServer(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const config = readApiConfig(environment);
  // Stores' own domains (P3-08a): DNS, the SSL provider, routing targets, free addresses.
  const domains = readDomainsConfig(environment);
  // Field encryption for values such as a store's IBAN (P4-03b): KMS takes its place at launch.
  const cipher = readFieldCipherConfig(environment);
  const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'api' });
  const valkey = createValkeyClient(config.REDIS_URL);
  const mailer = createSmtpMailer({ url: config.SMTP_URL, from: config.MAIL_FROM });
  const mediaConfig = readMediaConfig(environment);
  const media = {
    storage: createS3MediaStorage(mediaConfig.storage),
    urls: createImgproxyUrlBuilder(mediaConfig.imgproxy),
  };
  // Connects on first use, so the API starts and serves while Temporal is down (P2-09).
  const jobs = createTemporalJobStarter(readTemporalConfig(environment));
  // Assigned once the server exists, so identity warnings go to the request log.
  let logWarning: (message: string) => void = () => undefined;
  let logError: (message: string) => void = () => undefined;
  const auth = createIdentityAuth({
    database: database.db,
    secret: config.AUTH_SECRET,
    appUrl: config.APP_URL,
    platformUrl: config.PLATFORM_URL,
    passkeyRpId: config.PASSKEY_RP_ID,
    mailer,
    rateLimitStorage: createValkeyRateLimitStorage(valkey),
    checkLeakedPasswords: config.AUTH_CHECK_LEAKED_PASSWORDS,
    readInvitedEmail: (token) => readInvitedEmail(database, token),
    recordSecurityEvent: async ({ userId, kind, ip }) => {
      await recordUserSecurityEvent(database, { userId, action: `security.${kind}`, ip });
    },
    logger: {
      warn: (message) => {
        logWarning(message);
      },
      error: (message) => {
        logError(message);
      },
    },
  });
  // Theme previews (ADR-0022) are signed with a key derived from the auth secret.
  const themePreviewKey = createThemePreviewKey(config.AUTH_SECRET);
  // The storefront's reads run in the public store context, with signed image links (P3-03),
  // and show a theme draft for a valid preview token (P3-06a).
  // A protected store's visitors get access tokens signed with another derived key (P3-06d).
  // Product search by Meilisearch (P5-11, ADR-0034): each store's searches through its own
  // token; without the engine, or when it fails, the database searches as before.
  const searchConfig = readSearchConfig(environment);
  const productSearch = searchConfig
    ? createProductSearch(createSearchEngine(searchConfig), (message) => {
        console.warn(message);
      })
    : undefined;
  const onlineStore = {
    database,
    urls: media.urls,
    previewKey: themePreviewKey,
    accessKey: createStoreAccessKey(config.AUTH_SECRET),
    ...(productSearch ? { productSearch } : {}),
  };
  // The checkout's orders (P4-05): codes go by WhatsApp then SMS (the local inbox in
  // development), the transfer's IBAN is opened for its order's page only.
  // Card payments through the payment apps (P5-05): the simulator plays them while
  // PAYMENT_SIMULATOR is on.
  const paymentSetup = createApiPaymentSetup(config, database, cipher, valkey);
  // The stores' own WhatsApp numbers (P5-10): Meta's app, or the simulated Graph locally.
  const notificationsConfig = readNotificationsConfig(environment);
  const whatsapp = createWhatsappSetup(notificationsConfig, config.AUTH_SECRET);
  // Live shipping rates from the store's shipping apps (P5-08).
  const shippingSetup = createApiShippingSetup(config, database, cipher);
  const { shipping } = shippingSetup;
  // Subscriptions (P5-12): Stripe with the platform's key, else the simulator, else none.
  const billingSetup = createApiBillingSetup(config, database);
  const orderDependencies = {
    ...onlineStore,
    cipher,
    channels: createNotificationChannels(notificationsConfig, mailer, {
      database,
      cipher,
      whatsapp,
    }),
    ...createOrderKeys(config.AUTH_SECRET),
    isCardPaymentReady: (storeId: string) => isStoreTakingCards(paymentSetup.payments, storeId),
    calculateLiveRates: (
      storeId: string,
      rates: readonly LiveRateToQuote[],
      order: LiveRateOrder,
    ) => calculateLiveShippingRates(shipping, storeId, rates, order),
  };
  const app = buildServer({
    config,
    probes: {
      postgres: () => checkDatabaseConnection(database),
      valkey: () => checkValkeyConnection(valkey),
    },
    identityChecks: { database },
    site: {
      listPlans: () => listBillingPlans(database),
      sales: {
        submitSalesRequest: (request) =>
          submitSalesRequest({ database, mailer, salesEmail: config.SALES_EMAIL }, request),
        consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
        siteUrl: config.SITE_URL,
      },
    },
    ...(billingSetup.simulator ? { billingSimulator: billingSetup.simulator } : {}),
    appWebhooks: {
      payments: {
        handleWebhook: (...args) => handlePaymentWebhook(paymentSetup.payments, ...args),
      },
      shipping: shippingSetup.webhook,
      billing: billingSetup.webhook,
    },
    ...(shippingSetup.simulator ? { shippingSimulator: shippingSetup.simulator } : {}),
    ...(paymentSetup.simulator ? { paymentSimulator: paymentSetup.simulator } : {}),
    whatsapp: {
      database,
      appSecret: whatsapp.appSecret,
      verifyToken: whatsapp.verifyToken,
      simulator: notificationsConfig.WHATSAPP_PROVIDER === 'local',
      signup: whatsapp.signup,
      apiVersion: whatsapp.graph.apiVersion,
    },
    identity: {
      auth,
      appUrl: config.APP_URL,
      consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
    },
    graphql: {
      readSession: auth.readSession,
      database,
      storefrontDomain: config.STOREFRONT_DOMAIN,
      buildStorefrontUrl: domains.buildStorefrontUrl,
      domains,
      cipher,
      paymentApps: {
        apps: paymentSetup.payments.apps,
        webhookBaseUrl: paymentSetup.payments.webhookBaseUrl,
      },
      shippingApps: { carriers: shipping.carriers },
      messagingApps: { whatsapp },
      ...(productSearch ? { productSearch } : {}),
      ...(billingSetup.billing ? { billing: billingSetup.billing } : {}),
      themePreviewKey,
      trustedOrigins: [config.APP_URL, ...config.CORS_ORIGINS],
      consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
      mailer,
      appUrl: config.APP_URL,
      media,
      jobs,
      // The identity provider's simulator until Sumsub's account arrives (P5-03); its page is
      // served by this API behind the admin's `/api`.
      identity: createSimulatedIdentityVerifier(`${config.APP_URL}/api/identity-checks`),
    },
    ...(config.PLATFORM_URL
      ? {
          platformGraphql: {
            readPasskeySession: auth.readPasskeySession,
            database,
            cipher,
            storage: media.storage,
            platformUrl: config.PLATFORM_URL,
          },
        }
      : {}),
    ...(config.STOREFRONT_API_TOKEN
      ? {
          storefront: {
            token: config.STOREFRONT_API_TOKEN,
            reads: {
              readOnlineStore: (...args) => readOnlineStore(onlineStore, ...args),
              listOnlineStoreProducts: (...args) => listOnlineStoreProducts(onlineStore, ...args),
              findOnlineStoreProduct: (...args) => findOnlineStoreProduct(onlineStore, ...args),
              listOnlineStoreCollections: (...args) =>
                listOnlineStoreCollections(onlineStore, ...args),
              findOnlineStoreCollection: (...args) =>
                findOnlineStoreCollection(onlineStore, ...args),
              findOnlineStoreContentPage: (...args) =>
                findOnlineStoreContentPage(onlineStore, ...args),
              resolveStoreRedirect: (...args) => resolveStoreRedirect(onlineStore, ...args),
              listSitemapEntries: (...args) => listSitemapEntries(onlineStore, ...args),
              requestStoreAccess: (...args) => requestStoreAccess(onlineStore, ...args),
            },
            consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
          },
          // The checkout's routes (P4-04, P4-05, ADR-0027): the cart and orders, for the Worker.
          checkout: {
            token: config.STOREFRONT_API_TOKEN,
            cart: {
              readCart: (...args) => readCart(onlineStore, ...args),
              addCartLine: (...args) => addCartLine(onlineStore, ...args),
              updateCartLineQuantity: (...args) => updateCartLineQuantity(onlineStore, ...args),
              saveCartNote: (...args) => saveCartNote(onlineStore, ...args),
              listCartShippingRates: (...args) => listCartShippingRates(onlineStore, ...args),
              // The started checkouts and their reminder's links (P4-10).
              saveCartCheckoutContact: (...args) =>
                saveCartCheckoutContact(
                  { ...onlineStore, recoveryKey: createCartRecoveryKey(config.AUTH_SECRET) },
                  ...args,
                ),
              restoreCartFromReminder: (...args) => restoreCartFromReminder(database, ...args),
              applyCartReminderOptOut: (...args) => applyCartReminderOptOut(database, ...args),
            },
            payments: {
              startPayment: async (storeId, token, returnUrl, canRunFields) =>
                startOrderPayment(
                  paymentSetup.payments,
                  storeId,
                  await findOrderIdByTrackingToken(orderDependencies, storeId, token),
                  returnUrl,
                  canRunFields,
                ),
              // The shopper back from the provider's page: its state is read there (P5-06).
              readPayment: async (storeId, token) =>
                syncOrderPayment(
                  paymentSetup.payments,
                  storeId,
                  await findOrderIdByTrackingToken(orderDependencies, storeId, token),
                ),
            },
            orders: {
              calculateCheckoutQuote: (...args) =>
                calculateCheckoutQuote(orderDependencies, ...args),
              createOrder: (...args) => createOrder(orderDependencies, ...args),
              readOrderByTrackingToken: (...args) =>
                readOrderByTrackingToken(orderDependencies, ...args),
              sendOrderConfirmationCode: (...args) =>
                sendOrderConfirmationCode(orderDependencies, ...args),
              confirmOrderWithCode: (...args) => confirmOrderWithCode(orderDependencies, ...args),
              moveOrderToCashOnDelivery: (...args) =>
                moveOrderToCashOnDelivery(orderDependencies, ...args),
            },
            // The shopper's account (P4-08c): its code goes by the order code's channels.
            account: {
              sendCustomerSignInCode: (...args) =>
                sendCustomerSignInCode(orderDependencies, ...args),
              confirmCustomerSignIn: (...args) => confirmCustomerSignIn(orderDependencies, ...args),
              readCustomerSession: (...args) => readCustomerSession(database, ...args),
              revokeCustomerSession: (...args) => revokeCustomerSession(database, ...args),
              readOwnCustomer: (...args) => readOwnCustomer(database, ...args),
              saveOwnCustomerDetails: (...args) => saveOwnCustomerDetails(database, ...args),
              saveOwnCustomerAddress: (...args) => saveOwnCustomerAddress(database, ...args),
              deleteOwnCustomerAddress: (...args) => deleteOwnCustomerAddress(database, ...args),
              listCustomerOrders: (...args) => listCustomerOrders(database, ...args),
              readCustomerOrder: (...args) => readCustomerOrder(database, ...args),
              requestCustomerOrderReturn: (...args) =>
                requestCustomerOrderReturn(database, ...args),
            },
            consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
          },
        }
      : {}),
  });
  logWarning = (message) => {
    app.log.warn({ source: 'identity' }, message);
  };
  logError = (message) => {
    app.log.error({ source: 'identity' }, message);
  };
  const stop = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    mailer.close();
    await Promise.allSettled([
      closeDatabaseClient(database),
      closeValkeyClient(valkey),
      jobs.close(),
    ]);
  };
  process.once('SIGTERM', (signal) => void stop(signal));
  process.once('SIGINT', (signal) => void stop(signal));
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

if (import.meta.main) await startApiServer(process.env);
