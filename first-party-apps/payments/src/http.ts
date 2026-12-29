/**
 * The adapters' HTTP calls to their providers (P5-06): a timeout, JSON answers, and errors
 * that carry the status and the provider's own code, never the request (keys stay out of
 * logs and messages).
 * @module payment-apps
 */

/** How long a provider may take to answer. */
const PROVIDER_TIMEOUT_MS = 15_000;

/** A provider's refusal or failure: its HTTP status and, when it gave one, its error code. */
export class ProviderRequestError extends Error {
  /** The HTTP status, or 0 when the provider could not be reached. */
  readonly status: number;
  /** The provider's error code, if any. */
  readonly code: string | null;
  /**
   * The provider's error answer, for an adapter that reads more than its code (a declined
   * charge's payment). Not enumerable, so logs that serialise the error leave it out.
   */
  declare readonly answer: unknown;

  /**
   * Keeps what the provider answered: its status, code and answer, never the request.
   *
   * @param status - The HTTP status, or 0 when the provider could not be reached.
   * @param code - The provider's error code, if any.
   * @param answer - The provider's error answer, if any.
   */
  constructor(status: number, code: string | null, answer: unknown = null) {
    super(`The payment provider answered ${String(status)}${code ? ` (${code})` : ''}.`);
    this.name = 'ProviderRequestError';
    this.status = status;
    this.code = code;
    Object.defineProperty(this, 'answer', { value: answer, enumerable: false });
  }
}

/** One call to a provider. */
export interface ProviderRequest {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** A JSON body, or form fields (Stripe). */
  readonly body?: { readonly json: unknown } | { readonly form: URLSearchParams };
}

/**
 * Sends a request to a provider and reads its JSON answer.
 *
 * @param fetcher - `fetch`, replaceable in tests.
 * @param request - The call.
 * @param readCode - Reads the provider's error code from its error answer.
 * @returns The answer's JSON (`null` for an empty body).
 * @throws ProviderRequestError for an answer outside 2xx, or no answer (status 0).
 */
export async function requestProvider(
  fetcher: typeof fetch,
  request: ProviderRequest,
  readCode: (answer: unknown) => string | null,
): Promise<unknown> {
  const headers = new Headers({ accept: 'application/json', ...request.headers });
  let body: string | undefined;
  if (request.body && 'json' in request.body) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(request.body.json);
  } else if (request.body) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    body = request.body.form.toString();
  }
  const response = await fetcher(request.url, {
    method: request.method,
    headers,
    ...(body === undefined ? {} : { body }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  }).catch(() => null);
  if (!response) throw new ProviderRequestError(0, null);
  const text = await response.text().catch(() => '');
  let answer: unknown;
  try {
    answer = text === '' ? null : JSON.parse(text);
  } catch {
    answer = null;
  }
  if (!response.ok) throw new ProviderRequestError(response.status, readCode(answer), answer);
  return answer;
}

/**
 * Tells how a key check went from the provider's answer: refused keys (401, 403) are
 * `invalid`, no answer or a provider failure is `unreachable`.
 *
 * @param error - What the check threw.
 * @returns The problem.
 */
export function readCredentialProblem(error: unknown): 'invalid' | 'unreachable' {
  return error instanceof ProviderRequestError && (error.status === 401 || error.status === 403)
    ? 'invalid'
    : 'unreachable';
}

/**
 * Writes a minor-unit amount in major units with the currency's decimals, e.g. 52000 JOD →
 * `52.000`, 1999 USD → `19.99`.
 *
 * @param amount - In minor units (ADR-0016).
 * @param currency - The ISO currency.
 * @returns The decimal text.
 * @see readMinorAmount - the way back.
 */
export function formatMajorAmount(amount: number, currency: string): string {
  const digits = readCurrencyDigits(currency);
  const sign = amount < 0 ? '-' : '';
  const whole = String(Math.abs(amount)).padStart(digits + 1, '0');
  return digits === 0
    ? `${sign}${whole}`
    : `${sign}${whole.slice(0, -digits)}.${whole.slice(-digits)}`;
}

/**
 * Reads a major-unit amount (text or number) back into minor units.
 *
 * @param value - E.g. `52.000`, `19.99` or 19.99.
 * @param currency - The ISO currency.
 * @returns The amount in minor units.
 * @throws Error for a value that is not a plain decimal.
 * @see formatMajorAmount - the way there.
 */
export function readMinorAmount(value: string | number, currency: string): number {
  const digits = readCurrencyDigits(currency);
  const text = typeof value === 'number' ? value.toFixed(digits) : value;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!match) throw new Error('Not a decimal amount.');
  const fraction = (match[3] ?? '').padEnd(digits, '0').slice(0, digits);
  const minor = Number(`${match[2] ?? '0'}${fraction}`);
  return match[1] === '-' ? -minor : minor;
}

/**
 * The number of decimals of a currency's minor unit (ISO 4217), e.g. 3 for JOD.
 *
 * @param currency - The ISO currency.
 * @returns Its decimals.
 */
export function readCurrencyDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}
