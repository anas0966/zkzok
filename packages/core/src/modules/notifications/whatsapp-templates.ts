/**
 * The WhatsApp templates of a store's own number (P5-10, ADR-0033): the platform writes them
 * (owner's decision), submits them to the store's WhatsApp account when it connects, and keeps
 * Meta's review status per name and language. Only an approved template is sent from the
 * store's number; the platform's number keeps its own templates, made outside the platform.
 * @module notifications
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, eq } from 'drizzle-orm';
import type { FieldCipher } from '../../field-cipher.ts';
import { readStoreAppConnection } from '../apps/index.ts';
import type { CustomerMessage } from './messages.ts';
import { whatsappTemplates } from './schema.ts';
import { requireMessageSettingsAccess } from './settings.ts';
import { readWhatsappNumberCredentials } from './whatsapp-connector.ts';
import { MetaGraphError, requestMetaGraph, type MetaGraphOptions } from './whatsapp-graph.ts';

/** Where a template stands at Meta; only `approved` is sent (`failed`: Meta never took it). */
export const WHATSAPP_TEMPLATE_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'paused',
  'disabled',
  'failed',
] as const;
export type WhatsappTemplateStatus = (typeof WHATSAPP_TEMPLATE_STATUSES)[number];

/** The languages the platform writes its templates in. */
export const WHATSAPP_TEMPLATE_LANGUAGES = ['ar', 'en'] as const;
export type WhatsappTemplateLanguage = (typeof WHATSAPP_TEMPLATE_LANGUAGES)[number];

/** One of the platform's templates, in both languages. */
export interface WhatsappTemplateDefinition {
  /** Its name at Meta: lowercase letters, digits and underscores. */
  readonly name: string;
  /** Meta's category, which also sets its price. */
  readonly category: 'utility' | 'marketing';
  /**
   * The body, with positional variables in the order the message sends them; it never starts
   * or ends with a variable.
   */
  readonly bodies: Readonly<Record<WhatsappTemplateLanguage, string>>;
  /** An example value per variable, which Meta's review needs. */
  readonly examples: readonly string[];
  /** Which variable (from 0) is the page the link button opens. */
  readonly linkParameter: number;
  /** The link button's label. */
  readonly linkLabels: Readonly<Record<WhatsappTemplateLanguage, string>>;
}

/** The order variables: the store's name, the order's number and its page. */
const ORDER_EXAMPLES = ['Urban Threads', '#1042', 'https://urban.example.com/orders/1042'];

/** The order messages' link button. */
const ORDER_LINK = { ar: 'تتبّع الطلب', en: 'Track order' } as const;

/**
 * The platform's templates, one per customer message (screen 47), the names the messages
 * send (P4-09).
 */
export const PLATFORM_WHATSAPP_TEMPLATES: Readonly<
  Record<CustomerMessage, WhatsappTemplateDefinition>
> = {
  orderConfirmation: {
    name: 'order_confirmed',
    category: 'utility',
    bodies: {
      ar: 'تم تأكيد طلبك {{2}} من {{1}}. تابعه من هنا: {{3}} شكرًا لك!',
      en: 'Order {{2}} from {{1}} is confirmed. Follow it here: {{3}} Thank you!',
    },
    examples: ORDER_EXAMPLES,
    linkParameter: 2,
    linkLabels: ORDER_LINK,
  },
  shippingUpdate: {
    name: 'order_shipped',
    category: 'utility',
    bodies: {
      ar: 'طلبك {{2}} من {{1}} في الطريق إليك. تتبّعه من هنا: {{3}} نراك قريبًا!',
      en: 'Order {{2}} from {{1}} is on its way. Track it here: {{3}} See you soon!',
    },
    examples: ORDER_EXAMPLES,
    linkParameter: 2,
    linkLabels: ORDER_LINK,
  },
  orderCancelled: {
    name: 'order_cancelled',
    category: 'utility',
    bodies: {
      ar: 'أُلغي طلبك {{2}} من {{1}}. التفاصيل: {{3}} للاستفسار تواصل مع المتجر.',
      en: 'Order {{2}} from {{1}} was cancelled. Details: {{3}} Contact the store with any questions.',
    },
    examples: ORDER_EXAMPLES,
    linkParameter: 2,
    linkLabels: ORDER_LINK,
  },
  orderRefunded: {
    name: 'order_refunded',
    category: 'utility',
    bodies: {
      ar: 'صدر استرداد لطلبك {{2}} من {{1}}. التفاصيل: {{3}} شكرًا لصبرك.',
      en: 'A refund for order {{2}} from {{1}} was issued. Details: {{3}} Thank you for your patience.',
    },
    examples: ORDER_EXAMPLES,
    linkParameter: 2,
    linkLabels: ORDER_LINK,
  },
  abandonedCheckout: {
    name: 'cart_reminder',
    category: 'marketing',
    bodies: {
      ar: 'تركت منتجات في سلتك لدى {{1}}. سلتك بانتظارك هنا: {{2}} نراك قريبًا!',
      en: 'You left items in your cart at {{1}}. It is waiting for you here: {{2}} See you soon!',
    },
    examples: ['Urban Threads', 'https://urban.example.com/cart/recover'],
    linkParameter: 1,
    linkLabels: { ar: 'أكمل الطلب', en: 'Finish your order' },
  },
};

/** The store's dependencies for its templates. */
export interface WhatsappTemplateDependencies {
  readonly database: DatabaseClient;
  readonly cipher: FieldCipher;
  /** Graph's version, origin and fetch (the simulator's locally). */
  readonly graph: MetaGraphOptions;
}

/** A template as the store's people read it (screen 47, the app's page). */
export interface WhatsappTemplateView {
  /** The store message it carries (screen 47 shows its status by the WhatsApp switch). */
  readonly message: CustomerMessage;
  readonly name: string;
  readonly language: WhatsappTemplateLanguage;
  readonly category: string;
  readonly status: WhatsappTemplateStatus;
  readonly reason: string | null;
  readonly updatedAt: Date;
}

/**
 * Turns Meta's status (on creation or in `message_template_status_update`) into the
 * platform's.
 *
 * @param status - Meta's, e.g. `APPROVED`, `REJECTED`, `PAUSED`.
 * @returns The platform's status; an unknown one reads as pending.
 */
export function readWhatsappTemplateStatus(status: unknown): WhatsappTemplateStatus {
  switch (typeof status === 'string' ? status.toUpperCase() : '') {
    case 'APPROVED':
    case 'REINSTATED':
    case 'FLAGGED':
      return 'approved';
    case 'REJECTED':
      return 'rejected';
    case 'PAUSED':
      return 'paused';
    case 'DISABLED':
    case 'PENDING_DELETION':
    case 'DELETED':
    case 'ARCHIVED':
      return 'disabled';
    default:
      return 'pending';
  }
}

/**
 * Builds the request that creates a template in a store's account: its body with examples,
 * and a link button whose last part is the page (the store's address goes before it).
 *
 * @param template - The platform's template.
 * @param language - Its language.
 * @param storefrontOrigin - The store's address, e.g. `https://urban.example.com`.
 * @returns Graph's request body.
 */
export function buildWhatsappTemplateRequest(
  template: WhatsappTemplateDefinition,
  language: WhatsappTemplateLanguage,
  storefrontOrigin: string,
): Record<string, unknown> {
  const origin = storefrontOrigin.replace(/\/$/u, '');
  const page = template.examples[template.linkParameter] ?? `${origin}/`;
  return {
    name: template.name,
    category: template.category,
    language,
    parameter_format: 'positional',
    components: [
      {
        type: 'body',
        text: template.bodies[language],
        example: { body_text: [template.examples] },
      },
      {
        type: 'buttons',
        buttons: [
          {
            type: 'url',
            text: template.linkLabels[language],
            url: `${origin}/{{1}}`,
            example: [`${origin}/${readLinkSuffix(page)}`],
          },
        ],
      },
    ],
  };
}

/**
 * Reads the part of a page's address a link button adds after the store's address.
 *
 * @param page - The page, e.g. `https://urban.example.com/orders/1042?t=…`.
 * @returns Its path and query without the leading slash, e.g. `orders/1042?t=…`.
 */
export function readLinkSuffix(page: string): string {
  try {
    const url = new URL(page);
    return `${url.pathname}${url.search}`.replace(/^\//u, '');
  } catch {
    return '';
  }
}

/**
 * Submits the platform's templates to a connected store's WhatsApp account: each name and
 * language not yet pending or approved there. A template Meta refuses to take is kept as
 * `failed`, to submit again.
 *
 * @param deps - Database, cipher and Graph.
 * @param storeId - The store (its number connected).
 * @param storefrontOrigin - The store's address, for the link buttons.
 * @returns The store's templates.
 * @throws MetaGraphError when Graph cannot be reached at all (nothing is marked).
 * @see readWhatsappTemplateStatus - Meta's answer.
 */
export async function submitWhatsappTemplates(
  deps: WhatsappTemplateDependencies,
  storeId: string,
  storefrontOrigin: string,
): Promise<WhatsappTemplateView[]> {
  const { number, saved } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const connection = await readStoreAppConnection(
      { cipher: deps.cipher, webhookBaseUrl: '' },
      tx,
      storeId,
      'whatsapp',
    );
    return {
      number: connection ? readWhatsappNumberCredentials(connection.credentials) : null,
      saved: await tx.select().from(whatsappTemplates),
    };
  });
  if (!number) return [];
  for (const template of Object.values(PLATFORM_WHATSAPP_TEMPLATES)) {
    for (const language of WHATSAPP_TEMPLATE_LANGUAGES) {
      const row = saved.find((item) => item.name === template.name && item.language === language);
      if (row && (row.status === 'pending' || row.status === 'approved')) continue;
      let values: {
        metaTemplateId: string | null;
        status: WhatsappTemplateStatus;
        reason: string | null;
      };
      try {
        const request = buildWhatsappTemplateRequest(template, language, storefrontOrigin);
        // A template Meta already holds is edited (and reviewed again), not created twice.
        const known = row?.metaTemplateId ?? null;
        const created = await requestMetaGraph(deps.graph, {
          method: 'POST',
          path: known ? `/${known}` : `/${number.wabaId}/message_templates`,
          token: number.businessToken,
          body: known
            ? { category: request['category'], components: request['components'] }
            : request,
        });
        values = {
          metaTemplateId: known ?? (typeof created['id'] === 'string' ? created['id'] : null),
          status: known ? 'pending' : readWhatsappTemplateStatus(created['status']),
          reason: null,
        };
      } catch (error) {
        if (error instanceof MetaGraphError && error.isUnreachable()) throw error;
        values = {
          metaTemplateId: row?.metaTemplateId ?? null,
          status: 'failed',
          reason: error instanceof MetaGraphError ? `graph_${String(error.code)}` : 'graph',
        };
      }
      await runInTenantContext(deps.database, { storeId }, (tx) =>
        tx
          .insert(whatsappTemplates)
          .values({
            storeId,
            name: template.name,
            language,
            category: template.category,
            ...values,
          })
          .onConflictDoUpdate({
            target: [whatsappTemplates.storeId, whatsappTemplates.name, whatsappTemplates.language],
            set: { ...values, updatedAt: new Date() },
          }),
      );
    }
  }
  return runInTenantContext(deps.database, { storeId }, (tx) => readWhatsappTemplateViews(tx));
}

/**
 * Reads the store's templates, in the platform's order.
 *
 * @param tx - The store's transaction.
 * @returns The templates.
 */
async function readWhatsappTemplateViews(tx: TenantTransaction): Promise<WhatsappTemplateView[]> {
  const platform = Object.entries(PLATFORM_WHATSAPP_TEMPLATES) as [
    CustomerMessage,
    WhatsappTemplateDefinition,
  ][];
  const order = platform.map(([, template]) => template.name);
  const rows = await tx.select().from(whatsappTemplates);
  return rows
    .flatMap((row) => {
      const message = platform.find(([, template]) => template.name === row.name)?.[0];
      // A name the platform no longer submits (none yet) belongs to no message.
      return message ? [{ ...row, message }] : [];
    })
    .map((row) => ({
      message: row.message,
      name: row.name,
      language: row.language as WhatsappTemplateLanguage,
      category: row.category,
      status: row.status as WhatsappTemplateStatus,
      reason: row.reason,
      updatedAt: row.updatedAt,
    }))
    .sort(
      (a, b) =>
        order.indexOf(a.name) - order.indexOf(b.name) || a.language.localeCompare(b.language),
    );
}

/**
 * Lists the store's WhatsApp templates with their status (settings: view).
 *
 * @param database - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @returns The templates; none before the store connects its number.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listWhatsappTemplates(
  database: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<WhatsappTemplateView[]> {
  const context = await requireMessageSettingsAccess(database, userId, storeId, 'view');
  return runInTenantContext(database, context, (tx) => readWhatsappTemplateViews(tx));
}

/**
 * Submits again the templates Meta rejected or never took (settings: edit).
 *
 * @param deps - Database, cipher and Graph.
 * @param userId - The member.
 * @param storeId - The store.
 * @param storefrontOrigin - The store's address, for the link buttons.
 * @returns The templates.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`.
 * @throws MetaGraphError when Graph cannot be reached.
 * @see submitWhatsappTemplates - the submission.
 */
export async function retryWhatsappTemplates(
  deps: WhatsappTemplateDependencies,
  userId: string,
  storeId: string,
  storefrontOrigin: string,
): Promise<WhatsappTemplateView[]> {
  await requireMessageSettingsAccess(deps.database, userId, storeId, 'edit');
  return submitWhatsappTemplates(deps, storeId, storefrontOrigin);
}

/**
 * Whether a template is approved in the store's account, in its language.
 *
 * @param tx - The store's transaction.
 * @param name - The template's name.
 * @param language - Its language.
 * @returns True when it may be sent from the store's number.
 */
export async function isWhatsappTemplateApproved(
  tx: TenantTransaction,
  name: string,
  language: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ status: whatsappTemplates.status })
    .from(whatsappTemplates)
    .where(and(eq(whatsappTemplates.name, name), eq(whatsappTemplates.language, language)));
  return row?.status === 'approved';
}

/**
 * Applies Meta's `message_template_status_update` to the store's template, by Meta's id.
 *
 * @param tx - The store's transaction.
 * @param metaTemplateId - Meta's id of the template.
 * @param event - Meta's new status.
 * @param reason - Meta's reason, if any (`NONE` is none).
 * @returns Whether a template changed.
 */
export async function applyWhatsappTemplateStatus(
  tx: TenantTransaction,
  metaTemplateId: string,
  event: unknown,
  reason: unknown,
): Promise<boolean> {
  const changed = await tx
    .update(whatsappTemplates)
    .set({
      status: readWhatsappTemplateStatus(event),
      reason: typeof reason === 'string' && reason !== 'NONE' ? reason.slice(0, 200) : null,
      updatedAt: new Date(),
    })
    .where(eq(whatsappTemplates.metaTemplateId, metaTemplateId))
    .returning({ name: whatsappTemplates.name });
  return changed.length > 0;
}
