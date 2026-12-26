// The platform admin's test harness (P5-04): the app at a path with a stand-in API that
// answers GraphQL operations by name and records what was sent.
import { createMemoryHistory } from '@tanstack/react-router';
import { render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import en from '../messages/en.json';
import { PlatformApp } from '../src/platform-app.tsx';
import type { PlatformViewer } from '../src/platform-documents.ts';

/** One operation the stand-in API received. */
export interface SentOperation {
  readonly name: string;
  readonly variables: Record<string, unknown>;
}

/** How the stand-in API answers: data by operation name, or an error code. */
export type PlatformAnswers = Readonly<
  Record<string, ((variables: Record<string, unknown>) => unknown) | { readonly error: string }>
>;

/** The staff member most tests sign in as. */
export const OPS_VIEWER: PlatformViewer = {
  id: 'staff-1',
  name: 'Samer Khoury',
  email: 'samer@ops.test',
  role: 'ops',
};

/**
 * Replaces `fetch` with the stand-in API.
 *
 * @param answers - The answers by operation name.
 * @returns What it received, in order.
 */
export function stubPlatformApi(answers: PlatformAnswers): SentOperation[] {
  const sent: SentOperation[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      const name = /(?:query|mutation)\s+(\w+)/u.exec(body.query ?? '')?.[1] ?? '';
      const variables = body.variables ?? {};
      sent.push({ name, variables });
      const answer = answers[name];
      const payload =
        answer === undefined
          ? { errors: [{ extensions: { code: 'NOT_STUBBED' } }] }
          : typeof answer === 'function'
            ? // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
              { data: answer(variables) }
            : { errors: [{ extensions: { code: answer.error } }] };
      return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
    }),
  );
  return sent;
}

/**
 * Renders the platform admin, in English, at a path.
 *
 * @param path - Where to start.
 * @returns The render result.
 */
export function renderPlatformAt(path: string): RenderResult {
  return render(
    <PlatformApp
      initialLocale="en"
      initialCatalog={en}
      history={createMemoryHistory({ initialEntries: [path] })}
    />,
  );
}
