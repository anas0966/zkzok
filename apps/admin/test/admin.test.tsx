import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { compareCatalogs } from '@zkzok/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { fetchApiHealth } from '../src/api.ts';
import { AuthRequestError, readAuthErrorMessageKey, readSafeRedirectPath } from '../src/auth.ts';
import { AdminApp } from '../src/app.tsx';

// Answers /api/health/ready with the given status code and body.
function stubHealth(status: number, body: unknown): void {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('admin messages', () => {
  it('has the same keys and arguments in Arabic and English', () => {
    expect(compareCatalogs(en, ar)).toEqual([]);
  });
});

describe('fetchApiHealth', () => {
  it('treats 200 as ready, 503 as not ready, and anything else as an error', async () => {
    stubHealth(200, { status: 'ready' });
    expect(await fetchApiHealth()).toEqual({ status: 'ready' });
    stubHealth(503, { status: 'not_ready' });
    expect(await fetchApiHealth()).toEqual({ status: 'not_ready' });
    stubHealth(502, {});
    await expect(fetchApiHealth()).rejects.toThrow(/502/);
  });
});

// A signed-in user for the fake API.
const USER = {
  id: '0193a000-0000-7000-8000-0000000000c1',
  name: 'Rania Odeh',
  email: 'rania@odeh.test',
};

// Fakes the API: health answers ready unless `healthDown`, the session follows sign-in and
// sign-out, and `routes` overrides any path under /api.
function stubApi({
  signedIn = false,
  healthDown = false,
  routes = {},
}: {
  signedIn?: boolean;
  healthDown?: boolean;
  routes?: Record<string, (body: Record<string, unknown>) => Response>;
} = {}): { requests: { path: string; body: Record<string, unknown>; language: string | null }[] } {
  let session = signedIn;
  const requests: { path: string; body: Record<string, unknown>; language: string | null }[] = [];
  vi.stubGlobal('fetch', (input: string, init: RequestInit = {}) => {
    const path = input.replace(/^\/api/, '');
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const language = new Headers(init.headers).get('accept-language');
    requests.push({ path, body, language });
    const json = (value: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(value), { status }));
    const override = routes[path];
    if (override) {
      const response = override(body);
      if (
        response.ok &&
        (path === '/auth/sign-in/email' || path === '/auth/email-otp/verify-email')
      )
        session = true;
      return Promise.resolve(response);
    }
    if (path === '/health/ready') {
      return healthDown
        ? Promise.reject(new TypeError('Failed to fetch'))
        : json({ status: 'ready' });
    }
    if (path === '/auth/get-session') return json(session ? { user: USER, session: {} } : null);
    if (path === '/auth/sign-out') {
      session = false;
      return json({ success: true });
    }
    return json({ status: true });
  });
  return { requests };
}

// Renders the admin at a path.
function renderAdmin(path: string, locale: 'ar' | 'en' = 'en'): void {
  render(
    <AdminApp initialLocale={locale} history={createMemoryHistory({ initialEntries: [path] })} />,
  );
}

const ok = () => new Response(JSON.stringify({ status: true }), { status: 200 });
const fail = (status: number, code: string) =>
  new Response(JSON.stringify({ code, message: code }), { status });

describe('AdminApp shell', () => {
  it('shows the shell in Arabic, marks the current page, shows the API status and switches language', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/orders', 'ar');
    const nav = await screen.findByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(within(nav).getByRole('link', { name: 'الطلبات' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('heading', { name: 'لا طلبات بعد' })).toBeInTheDocument();
    expect(await screen.findByText('الخادم متصل')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');

    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');

    await userEvent.click(within(nav).getByRole('link', { name: 'Products' }));
    expect(await screen.findByRole('heading', { name: 'No products yet' })).toBeInTheDocument();
  });

  it('shows the server as unavailable when the health check cannot reach the API', async () => {
    stubApi({ signedIn: true, healthDown: true });
    renderAdmin('/');
    expect(await screen.findByText('Server unavailable')).toBeInTheDocument();
  });

  it('logs out and returns to the sign-in screen', async () => {
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/');
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent(USER.name);
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(requests.some((request) => request.path === '/auth/sign-out')).toBe(true);
  });
});

describe('session guards', () => {
  it('sends a guest to sign in, then back to the page they asked for', async () => {
    stubApi({ routes: { '/auth/sign-in/email': ok } });
    renderAdmin('/orders');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Email'), USER.email);
    await userEvent.type(screen.getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
  });

  it('sends a signed-in user away from the guest screens', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/sign-in');
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
  });
});

describe('sign-in (screen 50)', () => {
  it('reports wrong credentials and sends the request in the shown language', async () => {
    const { requests } = stubApi({
      routes: { '/auth/sign-in/email': () => fail(401, 'INVALID_EMAIL_OR_PASSWORD') },
    });
    renderAdmin('/sign-in', 'ar');
    await userEvent.type(await screen.findByLabelText('البريد الإلكتروني'), USER.email);
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'wrong pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('البريد أو كلمة المرور غير صحيحة.');
    const signIn = requests.find((request) => request.path === '/auth/sign-in/email');
    expect(signIn?.language).toBe('ar');
    expect(signIn?.body).toMatchObject({ email: USER.email, rememberMe: true });
  });

  it('sends an unconfirmed account to the code screen', async () => {
    stubApi({ routes: { '/auth/sign-in/email': () => fail(403, 'EMAIL_NOT_VERIFIED') } });
    renderAdmin('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), USER.email);
    await userEvent.type(screen.getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(/We sent a 6-digit code to/)).toHaveTextContent(USER.email);
  });

  it('shows and hides the password', async () => {
    stubApi();
    renderAdmin('/sign-in');
    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
  });
});

describe('sign-up and code (screens 01, 02)', () => {
  it('ticks the password rules live, then confirms the code and opens the admin', async () => {
    const { requests } = stubApi({
      routes: { '/auth/sign-up/email': ok, '/auth/email-otp/verify-email': ok },
    });
    renderAdmin('/sign-up');
    await userEvent.type(await screen.findByLabelText('Full name'), USER.name);
    await userEvent.type(screen.getByLabelText('Work email'), USER.email);
    await userEvent.type(screen.getByLabelText('Password'), 'abcdefgh');
    expect(screen.getByText('At least 8 characters').closest('li')).toHaveClass('text-success');
    expect(screen.getByText('At least one number').closest('li')).not.toHaveClass('text-success');
    await userEvent.type(screen.getByLabelText('Password'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resend code in 60 seconds/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Verification code'), '12a3456');
    expect(screen.getByLabelText('Verification code')).toHaveValue('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/auth/email-otp/verify-email')?.body).toEqual({
      email: USER.email,
      otp: '123456',
    });
  });

  it('does not submit a password that breaks the rules', async () => {
    const { requests } = stubApi();
    renderAdmin('/sign-up');
    await userEvent.type(await screen.findByLabelText('Full name'), USER.name);
    await userEvent.type(screen.getByLabelText('Work email'), USER.email);
    await userEvent.type(screen.getByLabelText('Password'), 'nodigits');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(requests.some((r) => r.path === '/auth/sign-up/email')).toBe(false);
  });

  it('explains a wrong code', async () => {
    stubApi({ routes: { '/auth/email-otp/verify-email': () => fail(400, 'INVALID_OTP') } });
    renderAdmin(`/verify-email?email=${encodeURIComponent(USER.email)}`);
    await userEvent.type(await screen.findByLabelText('Verification code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This code is wrong or has expired.',
    );
  });
});

describe('password reset (screens 51, 52)', () => {
  it('confirms the request the same way whatever the address', async () => {
    stubApi({ routes: { '/auth/request-password-reset': ok } });
    renderAdmin('/forgot-password');
    await userEvent.type(await screen.findByLabelText('Email'), 'nobody@odeh.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/If an account exists for this email/)).toBeInTheDocument();
  });

  it('checks the confirmation, sets the password and asks to log in again', async () => {
    const { requests } = stubApi({ routes: { '/auth/reset-password': ok } });
    renderAdmin('/reset-password?token=abc123');
    await userEvent.type(await screen.findByLabelText('New password'), 'new password 2');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'new password 3');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('The passwords do not match.')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Confirm password'));
    await userEvent.type(screen.getByLabelText('Confirm password'), 'new password 2');
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(
      await screen.findByText('Your password was changed. Log in with the new one.'),
    ).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/auth/reset-password')?.body).toEqual({
      token: 'abc123',
      newPassword: 'new password 2',
    });
  });

  it('explains a link without a token', async () => {
    stubApi();
    renderAdmin('/reset-password');
    expect(
      await screen.findByText('This link is incomplete. Ask for a new one.'),
    ).toBeInTheDocument();
  });
});

describe('auth helpers', () => {
  it('keeps only paths inside the admin as a redirect', () => {
    expect(readSafeRedirectPath('/orders?page=2')).toBe('/orders?page=2');
    for (const unsafe of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      42,
      undefined,
    ]) {
      expect(readSafeRedirectPath(unsafe)).toBe('/');
    }
  });

  it('maps server answers to messages', () => {
    expect(readAuthErrorMessageKey(new AuthRequestError(0, 'network'))).toBe(
      'admin.auth.error.network',
    );
    expect(readAuthErrorMessageKey(new AuthRequestError(429, 'rate_limited'))).toBe(
      'admin.auth.error.rateLimited',
    );
    expect(readAuthErrorMessageKey(new AuthRequestError(400, 'PASSWORD_COMPROMISED'))).toBe(
      'admin.auth.error.compromisedPassword',
    );
    expect(readAuthErrorMessageKey(new AuthRequestError(400, 'INVALID_TOKEN'))).toBe(
      'admin.auth.error.invalidToken',
    );
    expect(readAuthErrorMessageKey(new Error('x'))).toBe('admin.auth.error.unknown');
  });
});
