// Running GraphQL operations as a person against the real test database, with the
// API's context (shared by the module GraphQL tests).
import { graphql, type ExecutionResult } from 'graphql';
import { expect } from 'vitest';
import { createGraphqlSchema, type GraphqlContext } from '../src/graphql/index.ts';
import {
  createWhatsappSetup,
  readNotificationsConfig,
} from '../src/modules/notifications/index.ts';
import { createSimulatedPaymentRegistry } from '../src/modules/payments/index.ts';
import { createAccessEvaluator } from '../src/modules/permissions/index.ts';
import { createSimulatedShippingRegistry } from '../src/modules/shipping/index.ts';
import { fakeJobs } from './jobs-harness.ts';
import { imgproxy, storage } from './media-harness.ts';
import { client, STOREFRONT_TEST_CONTEXT } from './store-harness.ts';

const schema = createGraphqlSchema();

/** The payment apps as the simulator plays them (P5-06). */
const SIMULATED_PAYMENT_APPS = createSimulatedPaymentRegistry({
  apiUrl: 'http://payments.test/payment-simulator',
  publicUrl: 'http://payments.test/payment-simulator',
  apiKey: 'unused',
  webhookSecret: 'unused',
});

/** The stores' WhatsApp numbers as the simulated Graph plays them (P5-10). */
export const TEST_WHATSAPP_SETUP = createWhatsappSetup(
  readNotificationsConfig({ WHATSAPP_PROVIDER: 'local' }),
  'a-test-secret-of-at-least-32-characters!!',
);

/**
 * Runs an operation as a person.
 *
 * @param userId - The person.
 * @param source - The operation.
 * @param variableValues - Its variables.
 * @param change - What the request's context changes (e.g. a billing gateway).
 * @returns The result.
 */
export function runAs(
  userId: string,
  source: string,
  variableValues: Record<string, unknown> = {},
  change: Partial<GraphqlContext> = {},
): Promise<ExecutionResult> {
  const context: GraphqlContext = {
    viewer: { userId, name: 'Rania Odeh', email: `${userId}@catalog.test`, locale: 'en' },
    access: createAccessEvaluator(client, userId),
    database: client,
    ...STOREFRONT_TEST_CONTEXT,
    mailer: { sendMail: () => Promise.resolve(), close: () => undefined },
    appUrl: 'http://localhost:4320',
    media: { storage, urls: imgproxy },
    jobs: fakeJobs,
    origin: { ip: '203.0.113.9' },
    consumeRateLimit: () => Promise.resolve({ allowed: true }),
    // The payment simulator's connectors: they check keys by shape, never over the network.
    paymentApps: { apps: SIMULATED_PAYMENT_APPS, webhookBaseUrl: 'https://api.zkzok.test' },
    shippingApps: {
      carriers: createSimulatedShippingRegistry({
        publicUrl: 'https://shipping.zkzok.test',
        webhookSecret: 'whsec_shipping_test',
      }),
    },
    messagingApps: { whatsapp: TEST_WHATSAPP_SETUP },
    ...change,
  };
  return graphql({ schema, source, contextValue: context, variableValues });
}

/**
 * The data of a result that must have succeeded.
 *
 * @param result - The result.
 * @returns Its data.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the shape it expects.
export function readData<T>(result: ExecutionResult): T {
  expect(result.errors).toBeUndefined();
  return result.data as T;
}
