/**
 * Sales requests from the platform site (P5-13, screens 206 and 196): the form's fields are
 * checked, the request is kept through the owner's function, and the sales team gets an
 * email. A failed email never loses the request: it is counted for a later retry.
 * @module platform
 */
import { createTranslator, type SupportedLocale } from '@zkzok/i18n';
import type { DatabaseClient } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { renderEmailDocument, type EmailBlock, type Mailer } from '../mail/index.ts';
import ar from './messages/ar.json' with { type: 'json' };
import en from './messages/en.json' with { type: 'json' };

/** The forms that send requests: contact (206) and enterprise (196). */
export const SALES_REQUEST_KINDS = ['contact', 'enterprise'] as const;

/** What a contact request is about (206). */
export const SALES_TOPICS = [
  'newStore',
  'migration',
  'severalStores',
  'enterprise',
  'other',
] as const;

/** Monthly sales bands (206). */
export const SALES_BANDS = ['none', 'under10k', 'from10k', 'from50k', 'over250k'] as const;

/** How many stores an enterprise runs (196). */
export const SALES_STORE_COUNTS = ['2-5', '6-20', '21-50', '50+'] as const;

/** An enterprise's main market (196). */
export const SALES_MARKETS = ['sa', 'ae', 'jo', 'kw', 'gcc', 'other'] as const;

/** The longest free text a request may carry. */
const MESSAGE_MAX = 2000;

/**
 * Builds the rule for optional text: trimmed, at most `max` characters, empty means absent.
 *
 * @param max - The longest text allowed.
 * @returns The rule, giving the text or `null`.
 */
const buildOptionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .optional()
    .transform((value) => value ?? null);

/**
 * Builds the rule for an optional choice from a list: empty means absent.
 *
 * @param values - The allowed choices.
 * @returns The rule, giving the choice or `null`.
 */
const buildOptionalChoice = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.enum(values), z.literal('')])
    .optional()
    .transform((value) => (value === '' || value === undefined ? null : value));

/** The form's fields, as the site sends them. */
const SALES_REQUEST_SCHEMA = z.object({
  kind: z.enum(SALES_REQUEST_KINDS),
  locale: z.enum(['ar', 'en']),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).pipe(z.email()),
  phone: buildOptionalText(32).refine(
    (value) => value === null || /^[+\d\s()-]{6,32}$/u.test(value),
  ),
  company: buildOptionalText(160),
  topic: buildOptionalChoice(SALES_TOPICS),
  monthlySales: buildOptionalChoice(SALES_BANDS),
  stores: buildOptionalChoice(SALES_STORE_COUNTS),
  market: buildOptionalChoice(SALES_MARKETS),
  message: buildOptionalText(MESSAGE_MAX),
  replyArabic: z.literal('on').optional(),
});

/** A request as it is kept. */
export interface SalesRequest {
  readonly kind: (typeof SALES_REQUEST_KINDS)[number];
  readonly name: string;
  readonly email: string;
  readonly phone: string | null;
  readonly company: string | null;
  readonly topic: (typeof SALES_TOPICS)[number] | null;
  readonly monthlySales: (typeof SALES_BANDS)[number] | null;
  readonly stores: (typeof SALES_STORE_COUNTS)[number] | null;
  readonly market: (typeof SALES_MARKETS)[number] | null;
  readonly message: string | null;
  /** The language to reply in: Arabic when asked, otherwise the page's. */
  readonly replyLanguage: SupportedLocale;
}

/**
 * Reads the form's fields. The page's language decides the reply's, unless "reply in
 * Arabic" is ticked.
 *
 * @param fields - The form body, as strings.
 * @returns The request, or the first field that is wrong.
 */
export function parseSalesRequest(
  fields: Readonly<Record<string, unknown>>,
): { readonly request: SalesRequest } | { readonly invalid: string } {
  const parsed = SALES_REQUEST_SCHEMA.safeParse(fields);
  if (!parsed.success) return { invalid: String(parsed.error.issues[0]?.path[0] ?? 'form') };
  const { locale, replyArabic, ...request } = parsed.data;
  return { request: { ...request, replyLanguage: replyArabic ? 'ar' : locale } };
}

/**
 * Keeps a request (the table is reached only through the owner's function).
 *
 * @param client - The database client.
 * @param request - The request.
 * @returns Its id.
 */
export async function recordSalesRequest(
  client: DatabaseClient,
  request: SalesRequest,
): Promise<string> {
  const result = await client.db.execute<{ id: string }>(sql`select record_sales_request(
    ${request.kind}, ${request.name}, ${request.email}, ${request.phone}, ${request.company},
    ${request.topic}, ${request.monthlySales}, ${request.stores}, ${request.market},
    ${request.message}, ${request.replyLanguage}) as id`);
  const id = result[0]?.id;
  if (!id) throw new Error('The sales request was not recorded.');
  return id;
}

/** The sales email's catalogs; English is the reference. */
const SALES_EMAIL_CATALOGS = { en, ar } as const;

/**
 * Builds the sales team's email about a request: who, how to reach them, and what they
 * asked, with the sender's words as plain text (never HTML).
 *
 * @param request - The request.
 * @param locale - The sales team's language.
 * @returns The subject and the body in both formats.
 * @see renderEmailDocument - the layout.
 */
export function renderSalesRequestEmail(
  request: SalesRequest,
  locale: SupportedLocale,
): { readonly subject: string; readonly text: string; readonly html: string } {
  const t = createTranslator(locale, SALES_EMAIL_CATALOGS[locale]);
  const readLabel = (key: keyof typeof en) => t(key);
  const rows = [
    { label: readLabel('sales.email.name'), value: request.name },
    { label: readLabel('sales.email.email'), value: request.email },
    ...(request.phone ? [{ label: readLabel('sales.email.phone'), value: request.phone }] : []),
    ...(request.company
      ? [{ label: readLabel('sales.email.company'), value: request.company }]
      : []),
    ...(request.topic
      ? [
          {
            label: readLabel('sales.email.topic'),
            value: readLabel(`sales.topic.${request.topic}`),
          },
        ]
      : []),
    ...(request.monthlySales
      ? [
          {
            label: readLabel('sales.email.monthlySales'),
            value: readLabel(`sales.band.${request.monthlySales}`),
          },
        ]
      : []),
    ...(request.stores ? [{ label: readLabel('sales.email.stores'), value: request.stores }] : []),
    ...(request.market
      ? [
          {
            label: readLabel('sales.email.market'),
            value: readLabel(`sales.market.${request.market}`),
          },
        ]
      : []),
    {
      label: readLabel('sales.email.reply'),
      value: readLabel(request.replyLanguage === 'ar' ? 'sales.language.ar' : 'sales.language.en'),
    },
  ];
  const blocks: EmailBlock[] = [
    { type: 'heading', text: readLabel(`sales.email.heading.${request.kind}`) },
    { type: 'rows', rows },
    ...(request.message ? [{ type: 'paragraph' as const, text: request.message }] : []),
    { type: 'note', text: readLabel('sales.email.footer') },
  ];
  return {
    subject: t('sales.email.subject', { name: request.name }),
    ...renderEmailDocument(blocks, locale),
  };
}

/** What sending a request needs. */
export interface SalesRequestDependencies {
  readonly database: DatabaseClient;
  readonly mailer: Mailer;
  /** The sales team's address. */
  readonly salesEmail: string;
}

/**
 * Keeps a request and emails the sales team, replies going to the sender. A failed email is
 * counted on the request, which is kept either way.
 *
 * @param dependencies - The database, the mailer and the sales team's address.
 * @param request - The request.
 * @returns The request's id and whether the email went out.
 * @see recordSalesRequest - keeps it.
 * @see renderSalesRequestEmail - the email.
 */
export async function submitSalesRequest(
  { database, mailer, salesEmail }: SalesRequestDependencies,
  request: SalesRequest,
): Promise<{ readonly id: string; readonly emailed: boolean }> {
  const id = await recordSalesRequest(database, request);
  const email = renderSalesRequestEmail(request, 'en');
  const emailed = await mailer.sendMail({ to: salesEmail, replyTo: request.email, ...email }).then(
    () => true,
    () => false,
  );
  await database.db.execute(sql`select mark_sales_request_emailed(${id}, ${emailed})`);
  return { id, emailed };
}
