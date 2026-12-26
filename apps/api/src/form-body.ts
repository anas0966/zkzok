/**
 * HTML forms for the simulators' pages (P5-03b, P5-05): only the scopes that serve such a
 * page read form bodies; the rest of the API takes JSON only.
 * @module api
 */
import type { FastifyInstance } from 'fastify';

/**
 * Lets a route scope read `application/x-www-form-urlencoded` bodies, as a browser's form
 * sends them, into a plain object of strings.
 *
 * @param scope - The routes' scope (not the whole API).
 * @returns Nothing; the parser is added to the scope.
 */
export function addFormBodyParser(scope: FastifyInstance): void {
  scope.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, text, parsed) => {
      parsed(null, Object.fromEntries(new URLSearchParams(String(text))));
    },
  );
}
