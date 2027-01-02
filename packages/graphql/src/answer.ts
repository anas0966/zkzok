/**
 * Reading the API's GraphQL answers, the same way in every client (P6-02): the data, or the
 * first error's code and field.
 * @module graphql
 */

/** A failed GraphQL request: the first error's code, or `NETWORK` when no answer came. */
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
 * Reads the `data` of a GraphQL answer.
 *
 * @param response - The API's answer.
 * @returns The `data`, typed by the caller's document.
 * @throws GraphqlRequestError with the first error's code, `NETWORK` for a failed answer
 *   without JSON, or `INVALID_RESPONSE`.
 */
export async function readGraphqlAnswer<T>(response: Response): Promise<T> {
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
