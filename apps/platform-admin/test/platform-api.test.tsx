// The platform admin's requests and helpers (P5-04): GraphQL and identity failures, passkey
// sign-in (cancelled, failed, done), and the small rules the screens use.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertAuditActionToEnum } from '../src/audit-page.tsx';
import { selectMerchantVerification } from '../src/merchants-page.tsx';
import {
  PlatformRequestError,
  canUsePasskeys,
  requestPlatformGraphql,
  signInStaffWithPasskey,
  signOutStaff,
} from '../src/platform-api.ts';
import { readPlatformPathParam } from '../src/platform-app.tsx';
import { describePlatformError, formatPlanName } from '../src/platform-parts.tsx';
import { isReviewComplete } from '../src/review-page.tsx';
import { OPS_VIEWER, renderPlatformAt } from './platform-harness.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Answers every request with one response.
 *
 * @param response - What to answer, or an error to throw.
 * @returns The stand-in `fetch`.
 */
function stubFetch(response: Response | Error): ReturnType<typeof vi.fn> {
  const fetch = vi.fn(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response.clone()),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/**
 * Runs a request and returns its error code.
 *
 * @param work - The request.
 * @returns The code.
 */
async function catchRequestCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof PlatformRequestError) return error.code;
    throw error;
  }
  throw new Error('expected a PlatformRequestError');
}

/**
 * Makes the browser's passkey helpers present, with a given `credentials.get`.
 *
 * @param get - What `navigator.credentials.get` does.
 */
function stubWebAuthn(get: () => Promise<unknown>): void {
  class FakeCredential {
    static parseRequestOptionsFromJSON(options: unknown): unknown {
      return options;
    }

    toJSON(): unknown {
      return { id: 'credential' };
    }
  }
  vi.stubGlobal('PublicKeyCredential', FakeCredential);
  Object.defineProperty(navigator, 'credentials', { value: { get }, configurable: true });
}

describe('requests', () => {
  it('turns failures into codes', async () => {
    stubFetch(new Error('offline'));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('NETWORK');
    stubFetch(new Response('not json', { status: 200 }));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('INVALID_RESPONSE');
    stubFetch(new Response('bad gateway', { status: 502 }));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('NETWORK');
    stubFetch(Response.json({ errors: [{ message: 'no code' }] }));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('INTERNAL');
    stubFetch(Response.json({ errors: [{ extensions: { code: 'FORBIDDEN' } }] }));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('FORBIDDEN');
    stubFetch(Response.json({}));
    expect(await catchRequestCode(requestPlatformGraphql('{ x }'))).toBe('INVALID_RESPONSE');
  });

  it('signs out, and reports a refused or unreachable identity route', async () => {
    const fetch = stubFetch(new Response('', { status: 200 }));
    await signOutStaff();
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/sign-out',
      expect.objectContaining({ method: 'POST' }),
    );
    stubFetch(new Response('', { status: 429 }));
    expect(await catchRequestCode(signOutStaff())).toBe('AUTH_429');
    stubFetch(new Error('offline'));
    expect(await catchRequestCode(signOutStaff())).toBe('NETWORK');
  });

  it('signs in with a passkey, and tells a cancelled try from a failed one', async () => {
    expect(canUsePasskeys()).toBe(false);
    stubWebAuthn(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    expect(canUsePasskeys()).toBe(true);
    stubFetch(Response.json({ challenge: 'abc' }));
    expect(await catchRequestCode(signInStaffWithPasskey())).toBe('PASSKEY_CANCELLED');
    stubWebAuthn(() => Promise.reject(new Error('broken')));
    expect(await catchRequestCode(signInStaffWithPasskey())).toBe('PASSKEY_FAILED');
    stubWebAuthn(() => Promise.resolve(null));
    expect(await catchRequestCode(signInStaffWithPasskey())).toBe('PASSKEY_FAILED');
    stubWebAuthn(() =>
      Promise.resolve(new (globalThis.PublicKeyCredential as unknown as new () => object)()),
    );
    const fetch = stubFetch(Response.json({ challenge: 'abc' }));
    await signInStaffWithPasskey();
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/auth/passkey/verify-authentication',
      expect.objectContaining({ body: JSON.stringify({ response: { id: 'credential' } }) }),
    );
  });
});

describe('the sign-in page', () => {
  it('says a cancelled sign-in, then opens the merchants once signed in', async () => {
    let signedIn = false;
    stubWebAuthn(() =>
      signedIn
        ? Promise.resolve(new (globalThis.PublicKeyCredential as unknown as new () => object)())
        : Promise.reject(new DOMException('no', 'NotAllowedError')),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (url.startsWith('/api/auth/'))
          return Promise.resolve(Response.json({ challenge: 'abc' }));
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('PlatformViewer')) {
          return Promise.resolve(
            Response.json(
              signedIn
                ? // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
                  { data: { platformViewer: OPS_VIEWER } }
                : { errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] },
            ),
          );
        }
        return Promise.resolve(
          // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
          Response.json({ data: { platformMerchants: { total: 0, pageSize: 25, rows: [] } } }),
        );
      }),
    );
    const user = userEvent.setup();
    renderPlatformAt('/sign-in');
    await user.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
    expect(
      await screen.findByText('Sign-in was cancelled. Try again when you are ready.'),
    ).toBeInTheDocument();
    signedIn = true;
    await user.click(screen.getByRole('button', { name: 'Sign in with a passkey' }));
    expect(await screen.findByText('No merchant matches.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Merchants' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });
  });

  it('says when the browser cannot use passkeys', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(Response.json({ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] })),
      ),
    );
    renderPlatformAt('/sign-in');
    expect(await screen.findByText(/This browser cannot use passkeys/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeDisabled();
  });
});

describe('the screens’ rules', () => {
  it('maps errors, plans, path parameters, actions and verifications', () => {
    expect(describePlatformError(new PlatformRequestError('FORBIDDEN'))).toBe(
      'platform.error.forbidden',
    );
    expect(describePlatformError(new PlatformRequestError('INVALID_STATE'))).toBe(
      'platform.error.invalidState',
    );
    expect(describePlatformError(new PlatformRequestError('INCOMPLETE'))).toBe(
      'platform.error.incomplete',
    );
    expect(describePlatformError(new Error('x'))).toBe('platform.error.generic');
    const translate = (key: string) => `[${key}]`;
    expect(formatPlanName(translate, 'pro')).toBe('[platform.plan.pro]');
    expect(formatPlanName(translate, 'legacy')).toBe('legacy');
    expect(readPlatformPathParam({ storeId: 's1' }, 'storeId')).toBe('s1');
    expect(readPlatformPathParam({ storeId: 1 }, 'storeId')).toBe('');
    expect(readPlatformPathParam(null, 'storeId')).toBe('');
    expect(convertAuditActionToEnum('staff.added')).toBe('staff_added');
    expect(selectMerchantVerification(['verified', 'actionNeeded'])).toBe('actionNeeded');
    expect(selectMerchantVerification([])).toBeNull();
    const owner = {
      id: 'o',
      fullName: 'A',
      role: 'director',
      ownershipPercent: 100,
      nationality: 'JO',
      identityStatus: 'verified',
    };
    const document = {
      kind: 'articles',
      fileName: 'a.pdf',
      byteSize: 1,
      status: 'approved' as const,
      rejectionReason: null,
      uploadedAt: null,
    };
    const base = { documents: [document], owners: [owner] } as unknown as Parameters<
      typeof isReviewComplete
    >[0];
    expect(isReviewComplete(base)).toBe(true);
    expect(isReviewComplete({ ...base, owners: [] })).toBe(false);
    expect(isReviewComplete({ ...base, documents: [] })).toBe(false);
    expect(isReviewComplete({ ...base, owners: [{ ...owner, identityStatus: 'pending' }] })).toBe(
      false,
    );
  });
});
