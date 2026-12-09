/**
 * A small GraphQL client for the admin: POSTs JSON to `/api/graphql` with the session cookie
 * and the shown language. The full client is chosen in P1-09 (ADR-0013).
 * @module admin
 */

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
 * Runs one GraphQL operation and returns its data.
 *
 * @param query - The operation text.
 * @param variables - Its variables.
 * @returns The `data` of the answer.
 * @throws GraphqlRequestError with the first error's code, or `NETWORK`.
 */
export async function requestGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        accept: 'application/graphql-response+json, application/json',
        'content-type': 'application/json',
        'accept-language': document.documentElement.lang || 'ar',
      },
      body: JSON.stringify({ query, variables }),
    });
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
