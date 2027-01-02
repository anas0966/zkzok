/**
 * The admin's GraphQL client (ADR-0015): POSTs a typed document (`parseGraphql`) as JSON to
 * `/api/graphql` with the session cookie and the shown language; TanStack Query caches the
 * results.
 * @module admin
 */
import type { TadaDocumentNode } from 'gql.tada';
import { GraphqlRequestError, readGraphqlAnswer, readGraphqlText } from '@zkzok/graphql';

export { GraphqlRequestError };

/**
 * How long an answer asked for early (`startGraphqlRequestEarly`) may stand in for the same
 * request, in milliseconds: the first screen's load, not a later visit.
 */
export const EARLY_GRAPHQL_ANSWER_MS = 10_000;

/** Answers on their way for requests sent before the app asked (`startGraphqlRequestEarly`). */
const earlyAnswers = new Map<
  string,
  { readonly sentAt: number; readonly answer: Promise<Response> }
>();

/**
 * Builds a request's identity: its language and body. An early answer stands in only for a
 * request that is the same in both.
 *
 * @param operation - The document.
 * @param variables - Its variables.
 * @returns The language and the JSON body.
 */
function buildGraphqlRequest(
  operation: object,
  variables: Record<string, unknown> | undefined,
): { readonly language: string; readonly body: string } {
  return {
    language: document.documentElement.lang || 'ar',
    body: JSON.stringify({ query: readGraphqlText(operation), variables: variables ?? {} }),
  };
}

/**
 * Posts a request to the API with the session cookie and the shown language.
 *
 * @param request - Language and body, from `buildGraphqlRequest`.
 * @returns The server's response.
 */
function sendGraphqlRequest(request: {
  readonly language: string;
  readonly body: string;
}): Promise<Response> {
  return fetch('/api/graphql', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      accept: 'application/graphql-response+json, application/json',
      'content-type': 'application/json',
      'accept-language': request.language,
    },
    body: request.body,
  });
}

/**
 * Sends a read before the app's code has loaded (P4-01: the first screen's reads from the
 * early entry); the first `requestGraphql` of the same operation, variables and language uses
 * its answer instead of asking again. Only for reads: nothing is sent twice, but nothing
 * waits for it either.
 *
 * @param operation - The operation, from `parseGraphql`.
 * @param variables - Its variables, typed from the document.
 * @returns Nothing; the answer waits for its request.
 * @see requestGraphql - uses the answer.
 */
export function startGraphqlRequestEarly<T, V extends Record<string, unknown>>(
  operation: TadaDocumentNode<T, V>,
  ...[variables]: Record<string, never> extends V ? [V?] : [V]
): void {
  const request = buildGraphqlRequest(operation, variables);
  const answer = sendGraphqlRequest(request);
  // A failure is met by the request that takes the answer (or by nobody).
  answer.catch(() => undefined);
  earlyAnswers.set(`${request.language}\n${request.body}`, { sentAt: Date.now(), answer });
}

/**
 * Takes the early answer for a request, once, if it is still fresh.
 *
 * @param request - Language and body.
 * @returns The answer on its way, or `undefined`.
 */
function consumeEarlyGraphqlAnswer(request: {
  readonly language: string;
  readonly body: string;
}): Promise<Response> | undefined {
  const key = `${request.language}\n${request.body}`;
  const early = earlyAnswers.get(key);
  if (!early) return undefined;
  earlyAnswers.delete(key);
  return Date.now() - early.sentAt <= EARLY_GRAPHQL_ANSWER_MS ? early.answer : undefined;
}

/**
 * Runs one GraphQL operation and returns its data, typed from the document.
 *
 * @param operation - The operation, from `parseGraphql`.
 * @param variables - Its variables, typed from the document.
 * @returns The `data` of the answer.
 * @throws GraphqlRequestError with the first error's code, or `NETWORK`.
 * @see parseGraphql - typed documents.
 * @see readGraphqlAnswer - reads the answer.
 * @see startGraphqlRequestEarly - an answer asked for before the app loaded.
 */
export async function requestGraphql<T, V extends Record<string, unknown>>(
  operation: TadaDocumentNode<T, V>,
  ...[variables]: Record<string, never> extends V ? [V?] : [V]
): Promise<T> {
  const request = buildGraphqlRequest(operation, variables);
  let response: Response;
  try {
    response = await (consumeEarlyGraphqlAnswer(request) ?? sendGraphqlRequest(request));
  } catch {
    throw new GraphqlRequestError('NETWORK');
  }
  return readGraphqlAnswer<T>(response);
}
