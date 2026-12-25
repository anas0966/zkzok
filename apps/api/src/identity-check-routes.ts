/**
 * The identity provider's simulator (P5-03b): the page an owner's link opens while no real
 * provider is connected. It answers "verified" or "failed" for the check, as the provider's
 * webhook will. Served only when `IDENTITY_SIMULATOR` is on, never in production: whoever has
 * the link decides the result. A developer tool, in English only.
 * @module api
 */
import { encodeHtmlEntities } from '@zkzok/core/mail';
import { applyIdentityCheckResult } from '@zkzok/core/verification';
import type { DatabaseClient } from '@zkzok/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/** What the simulator's routes need. */
export interface IdentityCheckRoutesDependencies {
  readonly database: DatabaseClient;
}

/** A check's address: the simulator's ids. */
const CHECK_PARAMS = z.object({ checkId: z.string().regex(/^sim_[\w-]{1,80}$/u) });

/** The page's query: our reference for the owner. */
const CHECK_QUERY = z.object({ reference: z.string().min(3).max(200) });

/** The page's answer. */
const CHECK_RESULT = z.object({
  reference: z.string().min(3).max(200),
  status: z.enum(['verified', 'failed']),
});

/**
 * Renders the simulator's page around a message and, while the check is open, its two answers.
 *
 * @param body - The page's content (already escaped).
 * @returns The HTML document.
 */
function renderIdentityCheckPage(body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Identity check (simulator)</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem">
<h1>Identity check (simulator)</h1>${body}</body></html>`;
}

/**
 * Serves the simulator's page and its answer under `/identity-checks/:checkId`.
 *
 * @param app - The server.
 * @param dependencies - The database.
 * @returns Nothing.
 * @see applyIdentityCheckResult - records the answer.
 * @see createSimulatedIdentityVerifier - makes the links.
 */
export function registerIdentityCheckRoutes(
  app: FastifyInstance,
  { database }: IdentityCheckRoutesDependencies,
): void {
  void app.register((scope, _options, done) => {
    // The page's form posts as a browser does; only these routes read forms.
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_request, text, parsed) => {
        parsed(null, Object.fromEntries(new URLSearchParams(String(text))));
      },
    );
    scope.get('/identity-checks/:checkId', async (request, reply) => {
      const params = CHECK_PARAMS.safeParse(request.params);
      const query = CHECK_QUERY.safeParse(request.query);
      if (!params.success || !query.success) {
        return reply.code(404).send({ error: { code: 'not_found' } });
      }
      const reference = encodeHtmlEntities(query.data.reference);
      return reply.type('text/html; charset=utf-8').send(
        renderIdentityCheckPage(`<p>A real provider would ask for the ID and a selfie here.</p>
<form method="post">
<input type="hidden" name="reference" value="${reference}">
<button name="status" value="verified">Approve identity</button>
<button name="status" value="failed">Fail identity</button>
</form>`),
      );
    });
    scope.post('/identity-checks/:checkId', async (request, reply) => {
      const params = CHECK_PARAMS.safeParse(request.params);
      const body = CHECK_RESULT.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: { code: 'validation' } });
      }
      const applied = await applyIdentityCheckResult(database, {
        reference: body.data.reference,
        checkId: params.data.checkId,
        status: body.data.status,
      });
      if (!applied) return reply.code(404).send({ error: { code: 'not_found' } });
      return reply
        .type('text/html; charset=utf-8')
        .send(
          renderIdentityCheckPage(
            `<p role="status">Identity ${body.data.status}. You can close this page.</p>`,
          ),
        );
    });
    done();
  });
}
