/**
 * A fake API for the screens' tests: answers each GraphQL operation by its name, and keeps the
 * variables each one was sent with.
 * @module mobile
 */
import { jest } from '@jest/globals';

/** An operation's answer: its data, or an error to fail the request with. */
export type FakeAnswer = Readonly<Record<string, unknown>> | Error;

/** The requests made, in order: the operation's name and its variables. */
export const apiRequests: { name: string; variables: Record<string, unknown> }[] = [];

/**
 * Answers every GraphQL request from the table, by the operation's name.
 *
 * @param answers - Each operation's answer, e.g. `{ MobileStores: { myStores: [] } }`.
 */
export function answerApi(answers: Readonly<Record<string, FakeAnswer>>): void {
  apiRequests.length = 0;
  globalThis.fetch = jest.fn<typeof fetch>((_url, init) => {
    const body = JSON.parse(init?.body as string) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const name = /query (\w+)/u.exec(body.query)?.[1] ?? '';
    apiRequests.push({ name, variables: body.variables });
    const answer = answers[name];
    if (answer instanceof Error) return Promise.reject(answer);
    // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
    return Promise.resolve(Response.json({ data: answer ?? null }));
  });
}
