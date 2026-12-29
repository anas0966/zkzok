/**
 * Requests to Meta's Graph API for the stores' WhatsApp numbers (P5-10), as documented
 * (read 2026-12-29, see docs/tasks/P5-10-whatsapp.md): JSON in and out, the business token as a
 * bearer, and Graph's `{ error: { code, message } }` turned into one error the callers read.
 * @module notifications
 */

/** Where Graph is and how it is reached; the simulator passes its own fetch (P5-10). */
export interface MetaGraphOptions {
  /** The Graph API version, e.g. `v26.0` (`WHATSAPP_API_VERSION`). */
  readonly apiVersion: string;
  /** Graph's origin; `https://graph.facebook.com` unless a test points elsewhere. */
  readonly graphUrl?: string;
  /** The fetch to use (the runtime's; the simulator's in development and tests). */
  readonly fetcher?: typeof fetch;
}

/** One request to Graph. */
export interface MetaGraphRequest {
  readonly method: 'GET' | 'POST' | 'DELETE';
  /** The path after the version, e.g. `/<WABA_ID>/subscribed_apps`. */
  readonly path: string;
  /** The business token, when the call needs one. */
  readonly token?: string;
  /** Query parameters. */
  readonly query?: Readonly<Record<string, string>>;
  /** A JSON body. */
  readonly body?: unknown;
}

/** Graph refused the request (`code` is Graph's, or `null` when it said nothing), or was unreachable. */
export class MetaGraphError extends Error {
  /** Graph's error code (190: the token is not valid), or `null`. */
  readonly code: number | null;
  /** The HTTP status, or 0 when Graph was not reached. */
  readonly status: number;

  /**
   * Builds the error.
   *
   * @param code - Graph's error code, or `null`.
   * @param status - The HTTP status, or 0.
   */
  constructor(code: number | null, status: number) {
    super(`Graph request failed (${String(status)}${code === null ? '' : `, ${String(code)}`})`);
    this.name = 'MetaGraphError';
    this.code = code;
    this.status = status;
  }

  /**
   * Whether Graph could not be reached or failed on its side (a retry may work).
   *
   * @returns True for network failures and 5xx answers.
   */
  isUnreachable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

/**
 * Sends one request to Graph and reads its JSON answer.
 *
 * @param options - Version, origin and fetch.
 * @param request - Method, path, token, query and body.
 * @returns The answer's JSON.
 * @throws MetaGraphError when Graph answers with an error or cannot be reached.
 */
export async function requestMetaGraph(
  options: MetaGraphOptions,
  request: MetaGraphRequest,
): Promise<Record<string, unknown>> {
  const url = new URL(
    `${(options.graphUrl ?? 'https://graph.facebook.com').replace(/\/$/u, '')}/${encodeURIComponent(options.apiVersion)}${request.path}`,
  );
  for (const [name, value] of Object.entries(request.query ?? {})) {
    url.searchParams.set(name, value);
  }
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(url, {
      method: request.method,
      headers: {
        ...(request.token ? { authorization: `Bearer ${request.token}` } : {}),
        ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new MetaGraphError(null, 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MetaGraphError(null, response.status);
  }
  const answer = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (!response.ok || answer['error'] !== undefined) {
    const error = answer['error'] as { code?: unknown } | undefined;
    throw new MetaGraphError(
      typeof error?.code === 'number' ? error.code : null,
      response.ok ? 400 : response.status,
    );
  }
  return answer;
}
