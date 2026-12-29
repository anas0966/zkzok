/**
 * The WhatsApp channel over Meta's Cloud API (P4-02b), as documented (read 2026-12-22, see
 * docs/tasks/P4-02-events-notifications.md "مرجع Meta Cloud API"): one POST per message to
 * `graph.facebook.com/<version>/<phone-number-id>/messages` with an approved template; for an
 * authentication template, the code goes in the body and in the copy-code button.
 * @module notifications
 */
import { NotificationSendError, type NotificationChannel } from './channels.ts';

/** What the Cloud API channel needs; the token comes from the environment, never the code. */
export interface MetaWhatsappOptions {
  /** The Graph API version, e.g. `v26.0` (`WHATSAPP_API_VERSION`). */
  readonly apiVersion: string;
  /** The business phone number's id (`WHATSAPP_PHONE_NUMBER_ID`). */
  readonly phoneNumberId: string;
  /** A system user's access token (`WHATSAPP_ACCESS_TOKEN`). */
  readonly accessToken: string;
  /** The fetch to use (the runtime's; tests pass a fake). */
  readonly fetcher?: typeof fetch;
  /** Graph's origin; `https://graph.facebook.com` unless the simulator stands in (P5-10). */
  readonly graphUrl?: string;
}

/** Error codes no retry can fix (documented in Cloud API's error codes). */
const PERMANENT_ERROR_CODES = new Set([
  131026, 131021, 132000, 132001, 132012, 132015, 132016, 190,
]);

/** Graph API's error body. */
interface GraphErrorBody {
  readonly error?: { readonly code?: unknown };
  readonly messages?: readonly { readonly id?: unknown }[];
}

/**
 * Builds the WhatsApp channel over the Cloud API.
 *
 * @param options - Version, phone number id, token and fetch.
 * @returns The channel.
 * @throws NotificationSendError from `send`: permanent for the documented codes above (and a
 * message without a template), temporary otherwise.
 */
export function createMetaWhatsappChannel(options: MetaWhatsappOptions): NotificationChannel {
  const graph = (options.graphUrl ?? 'https://graph.facebook.com').replace(/\/$/u, '');
  const url = `${graph}/${encodeURIComponent(options.apiVersion)}/${encodeURIComponent(options.phoneNumberId)}/messages`;
  return {
    name: 'whatsapp',
    async send(message) {
      const template = message.whatsappTemplate;
      if (!template) throw new NotificationSendError('whatsapp_template_missing', true);
      // An authentication template carries its code in the body and the copy button; any
      // other carries its body's variables (P4-09).
      const components =
        template.code === undefined
          ? [
              {
                type: 'body',
                parameters: (template.parameters ?? []).map((text) => ({ type: 'text', text })),
              },
              // A store's own templates carry a link button to the message's page (P5-10).
              ...(template.linkSuffix === undefined
                ? []
                : [
                    {
                      type: 'button',
                      sub_type: 'url',
                      index: '0',
                      parameters: [{ type: 'text', text: template.linkSuffix }],
                    },
                  ]),
            ]
          : [
              { type: 'body', parameters: [{ type: 'text', text: template.code }] },
              {
                type: 'button',
                sub_type: 'url',
                index: '0',
                parameters: [{ type: 'text', text: template.code }],
              },
            ];
      let response: Response;
      try {
        response = await (options.fetcher ?? fetch)(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: message.to.replace(/^\+/u, ''),
            type: 'template',
            template: {
              name: template.name,
              language: { code: template.language },
              components,
            },
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new NotificationSendError('network', false);
      }
      let body: GraphErrorBody;
      try {
        body = (await response.json()) as GraphErrorBody;
      } catch {
        throw new NotificationSendError(`whatsapp_http_${String(response.status)}`, false);
      }
      const id = body.messages?.[0]?.id;
      if (response.ok && typeof id === 'string') return { providerMessageId: id };
      const code = typeof body.error?.code === 'number' ? body.error.code : null;
      throw new NotificationSendError(
        code === null ? `whatsapp_http_${String(response.status)}` : `whatsapp_${String(code)}`,
        code !== null && PERMANENT_ERROR_CODES.has(code),
      );
    },
  };
}
