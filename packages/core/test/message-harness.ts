// The store messages' test dependencies (P4-09, P4-10): a mailer and a WhatsApp channel that
// keep what they are given, the worker's message dependencies over them, and a way to take a
// test consumer's deliveries in one store.
import { reserveOutboxDeliveries, type OutboxDelivery } from '../src/modules/events/index.ts';
import type { OutgoingEmail } from '../src/modules/mail/index.ts';
import type { MessageDependencies } from '../src/modules/messages/index.ts';
import {
  createEmailChannel,
  type NotificationChannel,
  type NotificationMessage,
} from '../src/modules/notifications/index.ts';
import { ORDER_DEPS } from './order-harness.ts';
import { client } from './store-harness.ts';

/** The emails the fake mailer was given. */
export const mailed: OutgoingEmail[] = [];

/** The WhatsApp messages the fake channel was given. */
export const whatsapped: NotificationMessage[] = [];

/** A WhatsApp channel that keeps what it is given. */
const whatsapp: NotificationChannel = {
  name: 'whatsapp',
  send: (message) => {
    whatsapped.push(message);
    return Promise.resolve({ providerMessageId: `wa-${String(whatsapped.length)}` });
  },
};

/** The worker's message dependencies, over the fake channels. */
export const MESSAGE_DEPS: MessageDependencies = {
  database: client,
  channels: [
    whatsapp,
    createEmailChannel({
      sendMail: (email) => {
        mailed.push(email);
        return Promise.resolve();
      },
      close: () => undefined,
    }),
  ],
  trackingKey: ORDER_DEPS.trackingKey,
  recoveryKey: Buffer.alloc(32, 7),
  urls: ORDER_DEPS.urls,
  buildStorefrontUrl: (subdomain) => `http://${subdomain}.localhost:4330`,
  adminUrl: 'http://localhost:4320',
  platformFrom: 'zkzok <no-reply@zkzok.local>',
};

/**
 * Takes the deliveries waiting for a consumer in a store.
 *
 * @param consumer - The consumer.
 * @param storeId - The store.
 * @returns Its deliveries there, oldest first.
 */
export async function takeStoreDeliveries(
  consumer: string,
  storeId: string,
): Promise<OutboxDelivery[]> {
  const all = await reserveOutboxDeliveries(client, consumer, 500);
  return all.filter((delivery) => delivery.storeId === storeId);
}
