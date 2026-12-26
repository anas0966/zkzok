/**
 * The platform admin's calls to the API through the `/api` proxy (P5-04, ADR-0029): the
 * platform GraphQL on `/api/platform/graphql`, and passkey sign-in and sign-out on
 * `/api/auth`. The documents are plain strings; a test checks each against the platform
 * schema (`test/platform-documents.test.ts`).
 * @module platform-admin
 */

/** Why a platform request failed: the server's code (`FORBIDDEN`, `UNAUTHENTICATED`…) or ours. */
export class PlatformRequestError extends Error {
  /** E.g. `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE`, `INCOMPLETE`, `NETWORK`. */
  readonly code: string;

  /**
   * Records why a platform request failed.
   *
   * @param code - The error code.
   */
  constructor(code: string) {
    super(`platform request failed: ${code}`);
    this.name = 'PlatformRequestError';
    this.code = code;
  }
}

/**
 * Sends one GraphQL operation to the platform API and returns its data.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The data.
 * @throws PlatformRequestError with the first error's code, `NETWORK` or `INVALID_RESPONSE`.
 */
export async function requestPlatformGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/platform/graphql', {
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
    throw new PlatformRequestError('NETWORK');
  }
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  let answer: { data?: T | null; errors?: { extensions?: { code?: unknown } }[] };
  try {
    answer = (await response.json()) as typeof answer;
  } catch {
    throw new PlatformRequestError(response.ok ? 'INVALID_RESPONSE' : 'NETWORK');
  }
  const code = answer.errors?.[0]?.extensions?.code;
  if (answer.errors?.length)
    throw new PlatformRequestError(typeof code === 'string' ? code : 'INTERNAL');
  if (!answer.data) throw new PlatformRequestError('INVALID_RESPONSE');
  return answer.data;
}

/**
 * Sends one request to the identity routes.
 *
 * @param path - The route under `/api/auth`.
 * @param body - The JSON body; a GET without one.
 * @returns The JSON answer, or `null` for an empty one.
 * @throws PlatformRequestError `NETWORK`, or `AUTH_<status>` when refused.
 */
async function requestPlatformAuth(path: string, body?: Record<string, unknown>): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new PlatformRequestError('NETWORK');
  }
  if (!response.ok) throw new PlatformRequestError(`AUTH_${String(response.status)}`);
  const text = await response.text();
  return text ? (JSON.parse(text) as unknown) : null;
}

/**
 * Tells whether this browser can sign in with a passkey (the WebAuthn JSON helpers).
 *
 * @returns True when passkeys can be used here.
 */
export function canUsePasskeys(): boolean {
  return (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function'
  );
}

/**
 * Signs a staff member in with a passkey: the browser offers the passkeys saved for zkzok,
 * the person confirms, and a session marked `passkey` opens (ADR-0029).
 *
 * @returns Resolves once the session is open.
 * @throws PlatformRequestError `PASSKEY_CANCELLED`, `PASSKEY_FAILED`, `NETWORK` or `AUTH_<status>`.
 * @see canUsePasskeys - whether to offer it.
 */
export async function signInStaffWithPasskey(): Promise<void> {
  const options = (await requestPlatformAuth(
    '/passkey/generate-authenticate-options',
  )) as PublicKeyCredentialRequestOptionsJSON;
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new PlatformRequestError(
      name === 'NotAllowedError' || name === 'AbortError' ? 'PASSKEY_CANCELLED' : 'PASSKEY_FAILED',
    );
  }
  if (!(credential instanceof PublicKeyCredential))
    throw new PlatformRequestError('PASSKEY_FAILED');
  await requestPlatformAuth('/passkey/verify-authentication', { response: credential.toJSON() });
}

/**
 * Signs the staff member out (the session ends on the server).
 *
 * @returns Resolves once signed out.
 * @throws PlatformRequestError `NETWORK` or `AUTH_<status>`.
 */
export async function signOutStaff(): Promise<void> {
  await requestPlatformAuth('/sign-out', {});
}
