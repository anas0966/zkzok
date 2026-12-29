/**
 * Which WhatsApp number sends a message (P5-10, ADR-0033): the store's own, once connected and
 * the message's template approved there in its language; otherwise the platform's, which sends
 * codes and order updates but no marketing (owner's decision). The router keeps choosing the
 * channels; this is the WhatsApp channel it is given.
 * @module notifications
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import type { FieldCipher } from '../../field-cipher.ts';
import { readStoreAppConnection } from '../apps/index.ts';
import { NotificationSendError, type NotificationChannel } from './channels.ts';
import type { NotificationPurpose } from './rules.ts';
import {
  readWhatsappNumberCredentials,
  type WhatsappNumberCredentials,
} from './whatsapp-connector.ts';
import {
  isWhatsappTemplateApproved,
  PLATFORM_WHATSAPP_TEMPLATES,
  readLinkSuffix,
} from './whatsapp-templates.ts';

/** Marketing: the platform's number never sends it (a store's own number may). */
export const PLATFORM_NUMBER_REFUSED_PURPOSES: ReadonlySet<NotificationPurpose> = new Set([
  'abandonedCheckout',
]);

/** How the stores' own numbers are found and reached. */
export interface StoreWhatsappNumbers {
  readonly database: DatabaseClient;
  readonly cipher: FieldCipher;
  /**
   * Builds the channel of a store's own number: Cloud API with its token, or the local inbox
   * in development.
   *
   * @param number - The connected number.
   * @returns The channel.
   */
  readonly buildStoreChannel: (number: WhatsappNumberCredentials) => NotificationChannel;
}

/**
 * Finds the store's own number when it may send a template: connected, and the template
 * approved there in that language.
 *
 * @param numbers - Database and cipher.
 * @param storeId - The store.
 * @param template - The template's name and language.
 * @param template.name - Its name.
 * @param template.language - Its language.
 * @returns The number, or `null` for the platform's.
 */
async function findStoreWhatsappNumber(
  numbers: StoreWhatsappNumbers,
  storeId: string,
  template: { readonly name: string; readonly language: string },
): Promise<WhatsappNumberCredentials | null> {
  return runInTenantContext(numbers.database, { storeId }, async (tx) => {
    const connection = await readStoreAppConnection(
      { cipher: numbers.cipher, webhookBaseUrl: '' },
      tx,
      storeId,
      'whatsapp',
    );
    const number = connection ? readWhatsappNumberCredentials(connection.credentials) : null;
    if (!number) return null;
    return (await isWhatsappTemplateApproved(tx, template.name, template.language)) ? number : null;
  });
}

/**
 * Wraps the platform's WhatsApp channel so each store's messages go from its own number when
 * they can, with the template's link button pointing at the message's page.
 *
 * @param platform - The platform's number (Cloud API or the local inbox).
 * @param numbers - How the stores' numbers are found and reached.
 * @returns The WhatsApp channel for the router.
 * @throws NotificationSendError from `send`: `whatsapp_platform_marketing` (permanent) for
 *   marketing on the platform's number, so the router moves to the next channel.
 */
export function createStoreWhatsappChannel(
  platform: NotificationChannel,
  numbers: StoreWhatsappNumbers,
): NotificationChannel {
  const definitions = Object.values(PLATFORM_WHATSAPP_TEMPLATES);
  return {
    name: 'whatsapp',
    async send(message) {
      const template = message.whatsappTemplate;
      if (message.storeId && template && template.code === undefined) {
        const number = await findStoreWhatsappNumber(numbers, message.storeId, template);
        if (number) {
          const definition = definitions.find((item) => item.name === template.name);
          const page = definition ? template.parameters?.[definition.linkParameter] : undefined;
          return numbers.buildStoreChannel(number).send({
            ...message,
            whatsappTemplate: {
              ...template,
              ...(page ? { linkSuffix: readLinkSuffix(page) } : {}),
            },
          });
        }
      }
      if (PLATFORM_NUMBER_REFUSED_PURPOSES.has(message.purpose)) {
        throw new NotificationSendError('whatsapp_platform_marketing', true);
      }
      return platform.send(message);
    },
  };
}
