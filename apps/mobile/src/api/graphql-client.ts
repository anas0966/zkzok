/**
 * The phone's GraphQL client (P6-02): POSTs a typed document (`parseGraphql`, shared with the
 * admin) to the API with the session and the app's language, and reads the answer as the
 * admin does.
 * @module mobile
 */
import {
  GraphqlRequestError,
  readGraphqlAnswer,
  readGraphqlText,
  type ResultOf,
  type VariablesOf,
} from '@zkzok/graphql';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import type { TadaDocumentNode } from 'gql.tada';
import { readSessionCookie } from '../auth/session.ts';
import { readApiUrl } from './addresses.ts';

/**
 * Runs one GraphQL operation and returns its data, typed from the document. A phone sends
 * its session in the `cookie` header (no browser origin, so the API's forgery check does not
 * apply); the web build lets the browser send its cookie.
 *
 * @param operation - The operation, from `parseGraphql`.
 * @param locale - The app's language, for the server's messages.
 * @param variables - Its variables.
 * @returns The `data` of the answer.
 * @throws GraphqlRequestError with the first error's code, or `NETWORK`.
 * @see readGraphqlAnswer - reads the answer.
 */
export async function requestPhoneGraphql<
  D extends TadaDocumentNode<unknown, Record<string, unknown>>,
>(
  operation: D,
  locale: SupportedLocale,
  variables: VariablesOf<D> = {} as VariablesOf<D>,
): Promise<ResultOf<D>> {
  const cookie = await readSessionCookie();
  let response: Response;
  try {
    response = await fetch(`${readApiUrl()}/graphql`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        accept: 'application/graphql-response+json, application/json',
        'content-type': 'application/json',
        'accept-language': locale,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ query: readGraphqlText(operation), variables }),
    });
  } catch {
    throw new GraphqlRequestError('NETWORK');
  }
  return readGraphqlAnswer<ResultOf<D>>(response);
}
