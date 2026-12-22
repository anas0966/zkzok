/**
 * The admin's GraphQL client (ADR-0015): POSTs a typed document (`parseGraphql`) as JSON to
 * `/api/graphql` with the session cookie and the shown language; TanStack Query caches the
 * results.
 * @module admin
 */
import type { TadaDocumentNode } from 'gql.tada';
import { readGraphqlText } from './graphql/tada.ts';

/** A refused GraphQL request: the server's `code` (and `field` for validation). */
export class GraphqlRequestError extends Error {
  /** E.g. `UNAUTHENTICATED`, `SUBDOMAIN_TAKEN`, `VALIDATION`, `NETWORK`. */
  readonly code: string;
  /** The input field at fault, when the server names one. */
  readonly field: string | undefined;

  /**
   * Records why a GraphQL request failed.
   *
   * @param code - The error code.
   * @param field - The input field at fault, if any.
   */
  constructor(code: string, field?: string) {
    super(`graphql request failed: ${code}${field ? ` (${field})` : ''}`);
    this.name = 'GraphqlRequestError';
    this.code = code;
    this.field = field;
  }
}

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
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  let answer: { data?: T | null; errors?: { extensions?: { code?: unknown; field?: unknown } }[] };
  try {
    answer = (await response.json()) as typeof answer;
  } catch {
    throw new GraphqlRequestError(response.ok ? 'INVALID_RESPONSE' : 'NETWORK');
  }
  const [first] = answer.errors ?? [];
  if (first) {
    const { code, field } = first.extensions ?? {};
    throw new GraphqlRequestError(
      typeof code === 'string' ? code : 'INTERNAL',
      typeof field === 'string' ? field : undefined,
    );
  }
  if (!answer.data) throw new GraphqlRequestError('INVALID_RESPONSE');
  return answer.data;
}
