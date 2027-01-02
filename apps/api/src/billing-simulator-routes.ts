/**
 * The billing gateway's simulator page (P5-12): where an owner "saves" a test card while no
 * real gateway is set up, and answers a charge that asked for the bank's confirmation. The
 * card's last digits decide what its charges do (4242 pays, 0002 is declined, 3220 asks for
 * confirmation…). Served only with PAYMENT_SIMULATOR, never in production. A developer tool,
 * in English only.
 * @module api
 */
import {
  SIMULATED_BILLING_CARDS,
  SIMULATED_SIGNATURE_HEADER,
  syncBillingWebhook,
  type BillingNotifier,
  type createSimulatedBillingGateway,
  type SimulatedCardDigits,
} from '@zkzok/core/billing';
import { encodeHtmlEntities } from '@zkzok/core/mail';
import type { DatabaseClient } from '@zkzok/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addFormBodyParser } from './form-body.ts';
import { buildSimulatorPageReply } from './simulator-page.ts';

/** What the simulator's routes need. */
export interface BillingSimulatorRoutesDependencies {
  readonly database: DatabaseClient;
  /** The simulated gateway, which signs the card chosen and the bank's answer. */
  readonly gateway: ReturnType<typeof createSimulatedBillingGateway>;
  readonly notify: BillingNotifier;
  /** The admin's origin: the only place the page returns to. */
  readonly appUrl: string;
}

const DIGITS = Object.keys(SIMULATED_BILLING_CARDS) as [SimulatedCardDigits];

/** The page's query: saving a card for an account, or answering a charge. */
const PAGE_QUERY = z.union([
  z.object({ account: z.uuid(), return: z.url() }),
  z.object({ confirm: z.string().regex(/^ch_sim_[0-9a-f]{24}$/u) }),
]);

/** The card chosen. */
const CARD_CHOICE = z.object({ account: z.uuid(), return: z.url(), digits: z.enum(DIGITS) });

/** The bank's answer chosen. */
const CONFIRM_CHOICE = z.object({
  confirm: z.string().regex(/^ch_sim_[0-9a-f]{24}$/u),
  status: z.enum(['succeeded', 'failed']),
});

/**
 * Renders the simulator's page around its content.
 *
 * @param body - The page's content (already escaped).
 * @returns The HTML document.
 */
function renderBillingSimulatorPage(body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Billing gateway (simulator)</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 30rem; margin: 3rem auto; padding: 0 1rem">
<h1>Billing gateway (simulator)</h1>${body}</body></html>`;
}

/**
 * Tells whether a return address is on the admin's own origin (no open redirect).
 *
 * @param address - The address.
 * @param appUrl - The admin's origin.
 * @returns True when it is.
 */
function isAdminAddress(address: string, appUrl: string): boolean {
  return new URL(address).origin === new URL(appUrl).origin;
}

/**
 * Serves the simulator's page under `/billing-simulator`: the test cards for an account, and
 * the bank's question for a charge, whose answer goes through the billing webhook's own path.
 *
 * @param app - The server.
 * @param deps - The gateway, the database and the admin's origin.
 * @returns Nothing; the routes are added to `app`.
 * @see syncBillingWebhook - the answer's effect.
 */
export function registerBillingSimulatorRoutes(
  app: FastifyInstance,
  deps: BillingSimulatorRoutesDependencies,
): void {
  void app.register((scope, _options, done) => {
    addFormBodyParser(scope);
    scope.get('/billing-simulator', async (request, reply) => {
      const query = PAGE_QUERY.safeParse(request.query);
      if (!query.success) return reply.code(404).send({ error: { code: 'not_found' } });
      if ('confirm' in query.data) {
        const ref = encodeHtmlEntities(query.data.confirm);
        return buildSimulatorPageReply(reply).send(
          renderBillingSimulatorPage(`<p>The bank asks the owner to confirm this charge.</p>
<form method="post" action="billing-simulator/confirm">
<input type="hidden" name="confirm" value="${ref}">
<button name="status" value="succeeded">Confirm payment</button>
<button name="status" value="failed">Refuse payment</button>
</form>`),
        );
      }
      if (!isAdminAddress(query.data.return, deps.appUrl)) {
        return reply.code(400).send({ error: { code: 'validation' } });
      }
      const account = encodeHtmlEntities(query.data.account);
      const back = encodeHtmlEntities(query.data.return);
      const cards = DIGITS.map((digits) => {
        const card = SIMULATED_BILLING_CARDS[digits];
        const label = `${card.brand} •••• ${digits} (${card.result}${card.declineCode ? `: ${card.declineCode}` : ''})`;
        return `<button name="digits" value="${digits}">${encodeHtmlEntities(label)}</button>`;
      }).join('<br>');
      return buildSimulatorPageReply(reply).send(
        renderBillingSimulatorPage(`<p>Choose a test card to save.</p>
<form method="post" action="billing-simulator/cards">
<input type="hidden" name="account" value="${account}">
<input type="hidden" name="return" value="${back}">
${cards}
</form>`),
      );
    });
    scope.post('/billing-simulator/cards', async (request, reply) => {
      const choice = CARD_CHOICE.safeParse(request.body);
      if (!choice.success || !isAdminAddress(choice.data.return, deps.appUrl)) {
        return reply.code(400).send({ error: { code: 'validation' } });
      }
      const back = new URL(choice.data.return);
      back.searchParams.set(
        'setup',
        deps.gateway.signCardSetup(choice.data.account, choice.data.digits),
      );
      return reply.redirect(back.toString(), 303);
    });
    scope.post('/billing-simulator/confirm', async (request, reply) => {
      const choice = CONFIRM_CHOICE.safeParse(request.body);
      if (!choice.success) return reply.code(400).send({ error: { code: 'validation' } });
      const signed = deps.gateway.signChargeConfirmation(choice.data.confirm, choice.data.status);
      const result = await syncBillingWebhook(
        deps.database,
        deps.gateway,
        new Headers({ [SIMULATED_SIGNATURE_HEADER]: signed.signature }),
        signed.body,
        deps.notify,
      );
      return buildSimulatorPageReply(reply).send(
        renderBillingSimulatorPage(
          `<p role="status">Payment ${encodeHtmlEntities(result)}. You can close this page.</p>`,
        ),
      );
    });
    done();
  });
}
