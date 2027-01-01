import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { compareCatalogs } from '@zkzok/i18n';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import activityAr from '../messages/activity/ar.json' with { type: 'json' };
import activityEn from '../messages/activity/en.json' with { type: 'json' };
import inventoryAr from '../messages/inventory/ar.json' with { type: 'json' };
import inventoryEn from '../messages/inventory/en.json' with { type: 'json' };
import onlineStoreAr from '../messages/online-store/ar.json' with { type: 'json' };
import onlineStoreEn from '../messages/online-store/en.json' with { type: 'json' };
import productsAr from '../messages/products/ar.json' with { type: 'json' };
import productsEn from '../messages/products/en.json' with { type: 'json' };
import { fetchApiHealth } from '../src/api.ts';
import { createFakeLocation, createFakeShare, fakeInventory } from './fake-inventory.ts';
import { AuthRequestError, readAuthErrorMessageKey, readTotpSecret } from '../src/auth.ts';
import { chooseStoreHomeId } from '../src/router.tsx';
import {
  BACKUP_CODES,
  DONE_STORE,
  FAKE_ACCOUNT,
  ROLE_AREAS,
  TAKEN_SUBDOMAIN,
  TOTP_URI,
  USER,
  fail,
  fakeMember,
  fakeRole,
  fakeState,
  findSidebarNavigation,
  ok,
  renderAdmin,
  stubApi,
  twoFactorRequired,
  type FakeStore,
} from './admin-harness.tsx';

// Radix selects use pointer capture and scroll the chosen option into view; jsdom has neither.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => undefined;
Element.prototype.scrollIntoView = () => undefined;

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
    expect(compareCatalogs(productsEn, productsAr)).toEqual([]);
    expect(compareCatalogs(inventoryEn, inventoryAr)).toEqual([]);
    expect(compareCatalogs(activityEn, activityAr)).toEqual([]);
    expect(compareCatalogs(onlineStoreEn, onlineStoreAr)).toEqual([]);
  });

  it('keeps the sections’ keys out of the first-load catalog', () => {
    const shared = [productsEn, inventoryEn, activityEn, onlineStoreEn].flatMap((section) =>
      Object.keys(section).filter((key) => key in en),
    );
    expect(shared).toEqual([]);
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

describe('AdminApp shell', () => {
  it('shows the shell in Arabic, marks the current page, shows the API status and switches language', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/orders', 'ar');
    const nav = await findSidebarNavigation('التنقل الرئيسي');
    expect(await within(nav).findByRole('link', { name: 'الطلبات' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByRole('heading', { name: 'لا طلبات بعد' })).toBeInTheDocument();
    expect((await screen.findAllByText('الخادم متصل')).length).toBeGreaterThan(0);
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
    // The desktop header and the phone top bar both carry the status.
    expect((await screen.findAllByText('Server unavailable')).length).toBeGreaterThan(0);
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

  it('fills in the email the platform site sent', async () => {
    stubApi();
    window.history.replaceState(null, '', `/sign-up?email=${encodeURIComponent(USER.email)}`);
    renderAdmin('/sign-up');
    expect(await screen.findByLabelText('Work email')).toHaveValue(USER.email);
    window.history.replaceState(null, '', '/');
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

describe('two-factor sign-in (screen 54)', () => {
  it('asks for the app code after the password, then opens the admin', async () => {
    const { requests } = stubApi({
      routes: { '/auth/sign-in/email': twoFactorRequired, '/auth/two-factor/verify-totp': ok },
    });
    renderAdmin('/orders');
    await userEvent.type(await screen.findByLabelText('Email'), USER.email);
    await userEvent.type(screen.getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(
      await screen.findByRole('heading', { name: 'Two-factor authentication' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Use another account' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Authentication code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/auth/two-factor/verify-totp')?.body).toEqual({
      code: '123456',
      trustDevice: true,
    });
  });

  it('accepts a backup code instead', async () => {
    const { requests } = stubApi({ routes: { '/auth/two-factor/verify-backup-code': ok } });
    renderAdmin('/two-factor');
    await userEvent.click(await screen.findByRole('button', { name: 'Use a backup code' }));
    await userEvent.type(screen.getByLabelText('Backup code'), ' aaaaa-11111 ');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Trust this device for 30 days' }));
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/auth/two-factor/verify-backup-code')?.body).toEqual({
      code: 'aaaaa-11111',
      trustDevice: false,
    });
  });

  it('explains a wrong code and a locked account in Arabic', async () => {
    let attempt = 0;
    stubApi({
      routes: {
        '/auth/two-factor/verify-totp': () =>
          ++attempt === 1 ? fail(401, 'INVALID_CODE') : fail(423, 'ACCOUNT_TEMPORARILY_LOCKED'),
      },
    });
    renderAdmin('/two-factor', 'ar');
    await userEvent.type(await screen.findByLabelText('رمز المصادقة'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'تحقق' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('الرمز خاطئ أو انتهت صلاحيته');
    await userEvent.click(screen.getByRole('button', { name: 'تحقق' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('حسابك مقفل لمدة 15 دقيقة');
  });
});

describe('two-factor setup (screens 84, 53)', () => {
  it('goes from the profile through password, QR and code to the backup codes', async () => {
    const { requests } = stubApi({
      signedIn: true,
      routes: {
        '/auth/two-factor/enable': () =>
          new Response(JSON.stringify({ totpURI: TOTP_URI, backupCodes: BACKUP_CODES })),
        '/auth/two-factor/verify-totp': ok,
      },
    });
    renderAdmin('/profile');
    expect(await screen.findByText('Off')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Turn on two-factor' }));
    expect(await screen.findByText('Step 1 of 2')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      await screen.findByRole('img', { name: 'QR code for your authenticator app' }),
    ).toBeInTheDocument();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Enter the 6-digit code from the app'), '654321');
    await userEvent.click(screen.getByRole('button', { name: 'Verify & continue' }));

    expect(await screen.findByText('Step 2 of 2')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Save your backup codes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(BACKUP_CODES.length);
    expect(requests.find((r) => r.path === '/auth/two-factor/enable')?.body).toEqual({
      password: 'secret pass 1',
    });
    await userEvent.click(screen.getByRole('button', { name: 'I saved them' }));
    expect(await screen.findByText('On · app')).toBeInTheDocument();
  });

  it('reports a wrong password at the start of the setup', async () => {
    stubApi({
      signedIn: true,
      routes: { '/auth/two-factor/enable': () => fail(400, 'INVALID_PASSWORD') },
    });
    renderAdmin('/profile/two-factor');
    await userEvent.type(await screen.findByLabelText('Password'), 'wrong pass 1');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The password is incorrect.');
  });
});

describe('two-factor management (screen 84)', () => {
  it('issues new backup codes after the password', async () => {
    const { requests } = stubApi({
      signedIn: true,
      twoFactor: true,
      routes: {
        '/auth/two-factor/generate-backup-codes': () =>
          new Response(JSON.stringify({ status: true, backupCodes: BACKUP_CODES })),
      },
    });
    renderAdmin('/profile');
    expect(await screen.findByText('On · app')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New backup codes' }));
    const dialog = await screen.findByRole('dialog', { name: 'New backup codes' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(await within(dialog).findByText('aaaaa-11111')).toBeInTheDocument();
    expect(requests.some((r) => r.path === '/auth/two-factor/generate-backup-codes')).toBe(true);
  });

  it('turns two-factor off after the password', async () => {
    stubApi({ signedIn: true, twoFactor: true, routes: { '/auth/two-factor/disable': ok } });
    renderAdmin('/profile');
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn off two-factor?' });
    await userEvent.type(within(dialog).getByLabelText('Password'), 'secret pass 1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Two-factor authentication is off.')).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();
  });
});

describe('readTotpSecret', () => {
  it('groups the secret in fours and tolerates a broken link', () => {
    expect(readTotpSecret(TOTP_URI)).toBe('JBSW Y3DP EHPK 3PXP');
    expect(readTotpSecret('not a link')).toBe('');
    expect(readTotpSecret('otpauth://totp/x')).toBe('');
  });
});

// A browser with WebAuthn: `get` and `create` answer with a credential whose JSON is fixed,
// or fail with the given DOMException name.
function stubWebAuthn(failWith?: string): { created: () => number } {
  let created = 0;
  class FakePublicKeyCredential {
    static parseCreationOptionsFromJSON(options: unknown): unknown {
      return options;
    }
    static parseRequestOptionsFromJSON(options: unknown): unknown {
      return options;
    }
    toJSON(): unknown {
      return { id: 'cred-1', type: 'public-key' };
    }
  }
  const answer = () => {
    if (failWith) return Promise.reject(new DOMException('no', failWith));
    return Promise.resolve(new FakePublicKeyCredential());
  };
  vi.stubGlobal('PublicKeyCredential', FakePublicKeyCredential);
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      get: answer,
      create: () => {
        created += 1;
        return answer();
      },
    },
  });
  return { created: () => created };
}

const PASSKEYS = [
  {
    id: 'pk-1',
    name: null,
    provider: 'iCloud Keychain',
    createdAt: '2026-12-03T10:00:00.000Z',
    lastUsedAt: '2026-12-08T09:00:00.000Z',
  },
  {
    id: 'pk-2',
    name: 'Work laptop',
    provider: null,
    createdAt: '2026-12-05T10:00:00.000Z',
    lastUsedAt: null,
  },
];

describe('passkey sign-in (screen 50b)', () => {
  it('signs in with a passkey and no email', async () => {
    stubWebAuthn();
    const { requests } = stubApi({
      routes: {
        '/auth/passkey/generate-authenticate-options': () =>
          new Response(JSON.stringify({ challenge: 'abc', rpId: 'localhost' })),
        '/auth/passkey/verify-authentication': ok,
      },
    });
    renderAdmin('/orders');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
    expect(requests.find((r) => r.path === '/auth/passkey/verify-authentication')?.body).toEqual({
      response: { id: 'cred-1', type: 'public-key' },
    });
  });

  it('explains a cancelled passkey request in Arabic', async () => {
    stubWebAuthn('NotAllowedError');
    stubApi({
      routes: {
        '/auth/passkey/generate-authenticate-options': () =>
          new Response(JSON.stringify({ challenge: 'abc' })),
      },
    });
    renderAdmin('/sign-in', 'ar');
    await userEvent.click(await screen.findByRole('button', { name: 'الدخول بمفتاح مرور' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('أُلغي طلب مفتاح المرور');
  });

  it('hides the passkey button where the browser cannot use passkeys', async () => {
    stubApi();
    renderAdmin('/sign-in');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull();
  });
});

describe('managing passkeys (screen 84b)', () => {
  it('lists, renames, removes and adds passkeys', async () => {
    const webAuthn = stubWebAuthn();
    const { requests } = stubApi({
      signedIn: true,
      routes: {
        '/auth/passkey/list': () => new Response(JSON.stringify(PASSKEYS)),
        '/auth/passkey/update-passkey': ok,
        '/auth/passkey/delete-passkey': ok,
        '/auth/passkey/generate-register-options': () =>
          new Response(
            JSON.stringify({ challenge: 'abc', rp: { name: 'zkzok' }, user: { id: 'u' } }),
          ),
        '/auth/passkey/verify-registration': ok,
      },
    });
    renderAdmin('/profile');
    expect(await screen.findByText('2 keys')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Manage passkeys' }));
    const dialog = await screen.findByRole('dialog', { name: 'Passkeys' });
    expect(within(dialog).getByText('iCloud Keychain')).toBeInTheDocument();
    expect(
      within(dialog).getByText(/^Added \W?Dec 3, 2026\W? · Last used \W?Dec 8, 2026\W?$/u),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Not used yet/)).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole('button', { name: /^Rename \W?Work laptop\W?$/u }),
    );
    const field = within(dialog).getByLabelText('Passkey name');
    await userEvent.clear(field);
    await userEvent.type(field, 'Office PC');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^Remove \W?iCloud Keychain\W?$/u }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add a passkey' }));
    expect(await screen.findByText('Passkey added.')).toBeInTheDocument();

    expect(requests.find((r) => r.path === '/auth/passkey/update-passkey')?.body).toEqual({
      id: 'pk-2',
      name: 'Office PC',
    });
    expect(requests.find((r) => r.path === '/auth/passkey/delete-passkey')?.body).toEqual({
      id: 'pk-1',
    });
    expect(webAuthn.created()).toBe(1);
    expect(requests.some((r) => r.path === '/auth/passkey/verify-registration')).toBe(true);
  });

  it('shows "Not set" without passkeys', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/profile');
    expect(await screen.findByText('Not set')).toBeInTheDocument();
  });
});

describe('store setup wizard (screens 03–06)', () => {
  it('sends a person without a store to the wizard and walks all four steps', async () => {
    const stores: FakeStore[] = [];
    const { requests } = stubApi({ signedIn: true, stores });
    renderAdmin('/');
    expect(
      await screen.findByRole('heading', { name: 'Tell us about your store' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Store name'), 'Urban Threads');
    expect(screen.getByLabelText('Store address')).toHaveValue('urban-threads');
    expect(
      await screen.findByText('Free address. Connect your own domain later.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Fashion & apparel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      await screen.findByRole('heading', { name: 'Where will you sell?' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'JOD' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'USD' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'AED' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      await screen.findByRole('heading', { name: /^Choose a plan for \W?Urban Threads\W?$/u }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Selected' })).toBeInTheDocument();
    // Advanced at the price the platform published (P5-12), not the catalog's.
    expect(screen.getByText('$249.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Yearly/ }));
    expect(screen.getByText('$63.20')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      await screen.findByRole('heading', { name: /^\W?Urban Threads\W? is ready$/u }),
    ).toBeInTheDocument();
    expect(screen.getByText('urban-threads.zkzok.com')).toBeInTheDocument();
    expect(screen.getByText('3 of 6 done')).toBeInTheDocument();

    const graphqlInputs = requests
      .filter((r) => r.path === '/graphql')
      .map((r) => r.body['variables']);
    expect(graphqlInputs).toContainEqual({
      input: {
        name: 'Urban Threads',
        subdomain: 'urban-threads',
        industry: 'fashion',
        country: 'JO',
        sellingStage: 'starting',
      },
    });
    expect(graphqlInputs).toContainEqual({
      id: 'store-1',
      input: {
        languages: ['ar', 'en'],
        defaultLanguage: 'en',
        currencies: ['JOD', 'USD', 'AED'],
        defaultCurrency: 'JOD',
        primaryMarket: 'JO',
        otherMarkets: [],
      },
    });
    expect(graphqlInputs).toContainEqual({
      id: 'store-1',
      input: { plan: 'pro', billingInterval: 'yearly' },
    });
  });

  it('marks a taken address and keeps the person on the step', async () => {
    stubApi({ signedIn: true, stores: [] });
    renderAdmin('/setup');
    await userEvent.type(await screen.findByLabelText('Store name'), 'شوب');
    await userEvent.type(screen.getByLabelText('Store address'), TAKEN_SUBDOMAIN);
    expect(
      await screen.findByText('This address is already taken. Try another one.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Store address')).toHaveAttribute('aria-invalid', 'true');
  });

  it('saves and exits from the markets step, then offers to continue from home', async () => {
    const stores: FakeStore[] = [];
    stubApi({ signedIn: true, stores });
    renderAdmin('/setup', 'ar');
    await userEvent.type(await screen.findByLabelText('اسم المتجر'), 'Urban Threads');
    await userEvent.click(screen.getByRole('radio', { name: 'إلكترونيات' }));
    await userEvent.click(screen.getByRole('button', { name: 'متابعة' }));
    expect(await screen.findByRole('heading', { name: 'أين ستبيع؟' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'حفظ وخروج' }));
    expect(await screen.findByText(/أكمل إعداد/)).toBeInTheDocument();
    expect(stores[0]?.setupStep).toBe('plan');
  });
});

// The accessible name of a matrix cell ("Orders: Edit"), whose parts the translator isolates.
const cellName = (area: string, level: string): RegExp =>
  new RegExp(`^\\W?${area}\\W?: \\W?${level}\\W?$`, 'u');

describe('roles & permissions (screen 85)', () => {
  // The account's roles: two templates and one custom role held by a member.
  function seedRoles(): void {
    fakeState.roles = [
      fakeRole(
        'role-admin',
        'Admin',
        'admin',
        Object.fromEntries(ROLE_AREAS.map((area) => [area, 'edit'])),
      ),
      fakeRole(
        'role-accountant',
        'Accountant',
        'accountant',
        { orders: 'view', payouts: 'edit' },
        2,
      ),
      fakeRole('role-packers', 'Packers', null, { orders: 'view' }, 1),
    ];
  }

  it('shows the owner read-only and saves a template role’s matrix and limits', async () => {
    seedRoles();
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team/roles');
    expect(await screen.findByRole('heading', { name: 'Roles & permissions' })).toBeInTheDocument();
    expect(
      screen.getByText('The owner always has every permission. It cannot be edited or assigned.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: cellName('Orders', 'Edit') })).toBeDisabled();

    await userEvent.click(screen.getByRole('link', { name: /Accountant/ }));
    expect(await screen.findByText('Role template · used by 2 members')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: cellName('Orders', 'View') })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: cellName('Settings', 'Export') })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: cellName('Orders', 'Edit') }));
    await userEvent.click(screen.getByRole('checkbox', { name: cellName('Orders', 'Export') }));
    await userEvent.click(screen.getByRole('switch', { name: 'Approve refunds over a limit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save role' }));
    expect(await screen.findByText('Role saved.')).toBeInTheDocument();

    const saved = requests.find((r) => String(r.body['query']).includes('updateRole'))?.body[
      'variables'
    ] as {
      input: {
        name: string;
        permissions: { area: string; level: string; export: boolean }[];
        limits: unknown;
      };
    };
    expect(saved.input.name).toBe('Accountant');
    expect(saved.input.permissions.find((row) => row.area === 'orders')).toEqual({
      area: 'orders',
      level: 'edit',
      export: true,
    });
    expect(saved.input.limits).toEqual({
      hideCustomerContact: false,
      refundApprovalThresholdUsd: 200,
    });
  });

  it('creates a custom role and refuses a taken name', async () => {
    seedRoles();
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team/roles/new');
    const name = await screen.findByLabelText('Role name');
    expect(screen.getByRole('button', { name: 'Save role' })).toBeDisabled();
    await userEvent.type(name, 'Packers');
    await userEvent.click(
      screen.getByRole('radio', { name: cellName('Discounts & marketing', 'Edit') }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save role' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another role already has this name.',
    );

    await userEvent.clear(name);
    await userEvent.type(name, 'Marketing');
    await userEvent.click(screen.getByRole('button', { name: 'Save role' }));
    expect(await screen.findByText('Custom role · not used yet')).toBeInTheDocument();
    const created = requests.filter((r) => String(r.body['query']).includes('createRole')).at(-1)
      ?.body['variables'] as {
      input: { name: string; permissions: { area: string; level: string }[] };
    };
    expect(created.input.name).toBe('Marketing');
    expect(created.input.permissions.find((row) => row.area === 'marketing')?.level).toBe('edit');
  });

  it('explains why a role held by members cannot be deleted', async () => {
    seedRoles();
    stubApi({ signedIn: true });
    renderAdmin('/team/roles/role-packers');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this role?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete role' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This role is assigned to members.');
  });

  it('speaks Arabic', async () => {
    seedRoles();
    stubApi({ signedIn: true });
    renderAdmin('/team/roles/role-accountant', 'ar');
    expect(await screen.findByRole('heading', { name: 'محاسب' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: cellName('الطلبات', 'عرض') })).toBeChecked();
  });
});

// The team the activity tests filter by.
function seedTeamForActivity(): void {
  fakeState.roles = [fakeRole('role-accountant', 'Accountant', 'accountant', { orders: 'view' })];
  fakeState.members = [fakeMember('user-lina', 'Lina Khalil', [])];
  fakeState.invitations = [];
}

describe('team (screens 09, 10, 55)', () => {
  // An owner (the signed-in person), an accountant and a member without two-factor.
  function seedTeam(): void {
    fakeState.roles = [
      fakeRole('role-accountant', 'Accountant', 'accountant', {
        orders: 'view',
        payouts: 'edit',
        warehouses: 'view',
      }),
      fakeRole('role-support', 'Support', 'support', { orders: 'view', customers: 'edit' }),
    ];
    fakeState.members = [
      fakeMember(USER.id, USER.name, [], { email: USER.email, isOwner: true }),
      fakeMember('user-lina', 'Lina Khalil', [
        { roleId: 'role-accountant', roleName: 'Accountant', roleTemplate: 'accountant' },
      ]),
      fakeMember(
        'user-omar',
        'Omar Saeed',
        [{ roleId: 'role-support', roleName: 'Support', roleTemplate: 'support' }],
        { twoFactorEnabled: false, lastActiveAt: '2026-12-08T09:30:00.000Z' },
      ),
    ];
    fakeState.invitations = [
      {
        id: 'invite-1',
        email: 'sara@odeh.test',
        name: null,
        twoFactorRequired: true,
        sentAt: '2026-12-08T10:00:00.000Z',
        expiresAt: '2099-12-15T10:00:00.000Z',
        stores: [{ storeId: 'store-done', roleId: 'role-support' }],
      },
    ];
  }

  it('lists the team with stores and roles, searches, and resends a pending invite', async () => {
    seedTeam();
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team');
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeInTheDocument();
    const owner = screen.getByRole('row', { name: /Rania Odeh/ });
    expect(within(owner).getByText(/All stores · Owner/)).toBeInTheDocument();
    const lina = screen.getByRole('row', { name: /Lina Khalil/ });
    expect(within(lina).getByText(/Odeh Home · Accountant/)).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /Omar Saeed/ })).getByText('Off'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for Rania/ })).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search members…' }), 'omar');
    expect(screen.queryByRole('row', { name: /Lina Khalil/ })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Omar Saeed/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /Pending invites/ }));
    const invite = await screen.findByRole('row', { name: /sara@odeh\.test/ });
    expect(within(invite).getByText(/Odeh Home · Support/)).toBeInTheDocument();
    await userEvent.click(within(invite).getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText('The invitation was sent again')).toBeInTheDocument();
    expect(requests.some((r) => String(r.body['query']).includes('resendInvitation'))).toBe(true);
  });

  it('invites someone with a role per store, previewing the role read-only', async () => {
    seedTeam();
    fakeInventory.locations = [
      createFakeLocation({ name: 'Amman Central', stores: [createFakeShare('store-done')] }),
      createFakeLocation({
        name: 'Old Depot',
        archived: true,
        stores: [createFakeShare('store-done')],
      }),
    ];
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team');
    await userEvent.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a team member' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(within(dialog).getByText('Choose at least one store.')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Email'), 'sami@odeh.test');
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: /Give access to .?Odeh Home/ }),
    );
    expect(
      within(dialog).getByText(/Permissions · .?Support.? in .?Odeh Home/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('radio', { name: cellName('Customers', 'Edit') }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole('radio', { name: cellName('Customers', 'Edit') }),
    ).toBeDisabled();
    // Shared warehouses (P2-11): a summary of what the chosen roles reach, not a switch.
    expect(within(dialog).getByText('No access to shared warehouses')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Role in .?Odeh Home/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Accountant' }));
    expect(within(dialog).getByText('Access to shared warehouses')).toBeInTheDocument();
    expect(within(dialog).getByText(/Amman Central.? · view stock/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Role in .?Odeh Home/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Support' }));
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Require two-factor authentication' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/Invitation sent to .?sami@odeh\.test/)).toBeInTheDocument();
    const sent = requests.find((r) => String(r.body['query']).includes('inviteTeamMember'))?.body[
      'variables'
    ] as { input: unknown };
    expect(sent.input).toEqual({
      email: 'sami@odeh.test',
      name: null,
      stores: [{ storeId: 'store-done', roleId: 'role-support' }],
      twoFactorRequired: true,
      expiresInDays: 7,
    });
  });

  it('lets a new person join from the link with a password', async () => {
    seedTeam();
    const { requests } = stubApi({ routes: { '/auth/invitation/sign-up': ok } });
    renderAdmin('/invite/good');
    expect(
      await screen.findByRole('heading', { name: /Join the team, .?Lina/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Ahmad Odeh.? invited you/)).toBeInTheDocument();
    expect(screen.getByText(/Orders.? \(.?View/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('lina@odeh.test')).toHaveAttribute('readonly');
    await userEvent.type(screen.getByLabelText('Create a password'), 'correct-horse-7');
    await userEvent.click(screen.getByRole('button', { name: 'Accept & join' }));
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    const signUp = requests.find((r) => r.path === '/auth/invitation/sign-up');
    expect(signUp?.body).toEqual({ token: 'good', name: 'Lina', password: 'correct-horse-7' });
    expect(requests.some((r) => String(r.body['query']).includes('acceptInvitation'))).toBe(true);
  });

  it('explains an unusable link, and speaks Arabic', async () => {
    seedTeam();
    stubApi();
    renderAdmin('/invite/bad');
    expect(await screen.findByText('This invite can’t be used')).toBeInTheDocument();
    cleanup();
    stubApi({ signedIn: true });
    renderAdmin('/team', 'ar');
    expect(await screen.findByRole('heading', { name: 'الفريق' })).toBeInTheDocument();
  });

  it('edits a member’s access, removes a member, and refuses an existing member', async () => {
    seedTeam();
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team');
    await userEvent.click(await screen.findByRole('button', { name: /Actions for .?Lina Khalil/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit access' }));
    let dialog = await screen.findByRole('dialog', { name: /Edit access · .?Lina Khalil/ });
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Same role in all selected stores' }),
    );
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: /Give access to .?Odeh Home/ }),
    );
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: /Give access to .?Odeh Home/ }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));
    expect(await screen.findByText('Access saved')).toBeInTheDocument();
    const saved = requests.find((r) => String(r.body['query']).includes('updateTeamMember'))?.body[
      'variables'
    ];
    expect(saved).toEqual({
      id: 'account-1',
      user: 'user-lina',
      stores: [{ storeId: 'store-done', roleId: 'role-support' }],
    });

    await userEvent.click(screen.getByRole('button', { name: /Actions for .?Omar Saeed/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove from team' }));
    dialog = await screen.findByRole('dialog', { name: /Remove .?Omar Saeed/ });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove from team' }));
    expect(await screen.findByText(/Omar Saeed.? was removed from the team/)).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Omar Saeed/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Invite member' }));
    dialog = await screen.findByRole('dialog', { name: 'Invite a team member' });
    await userEvent.type(within(dialog).getByLabelText('Email'), 'lina@odeh.test');
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: /Give access to .?Odeh Home/ }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This person is already in the team.',
    );
  });

  it('transfers ownership after the account name is typed, and exports the team as CSV', async () => {
    seedTeam();
    const files: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          files.push(blob);
          return 'blob:team';
        },
        revokeObjectURL: () => undefined,
      }),
    );
    fakeState.members.push(fakeMember('user-eq', '=HYPERLINK(1)', []));
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/team');
    await userEvent.click(await screen.findByRole('button', { name: 'Export' }));
    const csv = await files[0]?.text();
    expect(csv).toContain('"Lina Khalil","lina@odeh.test","Odeh Home · Accountant","on",""');
    expect(csv).toContain(`"'=HYPERLINK(1)"`);

    await userEvent.click(screen.getByRole('button', { name: /Actions for .?Lina Khalil/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Transfer ownership' }));
    const dialog = await screen.findByRole('dialog', { name: 'Transfer account ownership' });
    expect(within(dialog).getByText(/Lina Khalil.? becomes the owner/)).toBeInTheDocument();
    const transfer = within(dialog).getByRole('button', { name: 'Transfer ownership' });
    expect(transfer).toBeDisabled();
    const confirm = within(dialog).getByLabelText(/Type “.?Odeh Retail.?” to confirm/);
    await userEvent.type(confirm, 'Odeh Retail');
    await userEvent.click(transfer);
    expect(await screen.findByText(/Lina Khalil.? is now the owner/)).toBeInTheDocument();
    expect(
      requests.find((r) => String(r.body['query']).includes('transferAccountOwnership'))?.body[
        'variables'
      ],
    ).toEqual({ id: 'account-1', owner: 'user-lina', confirmation: 'Odeh Retail' });
  });

  it('shows the way in that fits who opens the link', async () => {
    seedTeam();
    stubApi({ signedIn: true });
    renderAdmin('/invite/good');
    expect(
      await screen.findByText(
        /signed in as .?rania@odeh\.test.?, but this invite is for .?lina@odeh\.test/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Create a password')).toBeInTheDocument();
    cleanup();

    stubApi({ signedIn: true });
    renderAdmin('/invite/known');
    await userEvent.click(await screen.findByRole('button', { name: 'Accept & join' }));
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    cleanup();

    stubApi();
    renderAdmin('/invite/known');
    expect(await screen.findByRole('link', { name: 'Sign in to accept' })).toHaveAttribute(
      'href',
      '/sign-in?redirect=%2Finvite%2Fknown',
    );
  });
});

describe('activity log (screen 86) and recent activity', () => {
  it('describes each event, filters, loads more and exports', async () => {
    seedTeamForActivity();
    const files: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          files.push(blob);
          return 'blob:activity';
        },
        revokeObjectURL: () => undefined,
      }),
    );
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/activity');
    expect(await screen.findByRole('heading', { name: 'Activity log' })).toBeInTheDocument();
    const invited = await screen.findByRole('row', { name: /Invited .?sami@odeh\.test/ });
    expect(within(invited).getByText(/Accountant.? in .?Odeh Home/)).toBeInTheDocument();
    expect(within(invited).getByText('94.249.x.x')).toHaveAttribute('dir', 'ltr');
    expect(within(invited).getByText(/^Today/)).toBeInTheDocument();
    const failed = screen.getByRole('row', { name: /Failed sign-in/ });
    expect(within(failed).getByText('Account')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText(/Chose the .?Pro.? plan for .?Odeh Home/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search activity…' }), 'sami');
    const searched = requests.filter((r) => String(r.body['query']).includes('activityLog')).at(-1)
      ?.body['variables'] as { filter: Record<string, unknown> };
    expect(searched.filter).toEqual({ periodDays: 7, search: 'sami' });

    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    await vi.waitFor(() => {
      expect(files).toHaveLength(1);
    });
    const csv = await files[0]?.text();
    expect(csv).toContain('"Lina Khalil","Odeh Home"');
  });

  it('describes product and stock events, and filters by their types', async () => {
    seedTeamForActivity();
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/activity');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(
      await screen.findByText(/Deleted 7 products: .?Linen Shirt and Clay Mug/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/Adjusted stock by .?-3.? \(Damaged\), now 9/u)).toBeInTheDocument();
    // The online store's events name what they changed (P3-10).
    expect(screen.getByText('Published theme version 4')).toBeInTheDocument();
    expect(screen.getByText('Turned off the store’s password')).toBeInTheDocument();
    expect(
      screen.getByText(/Connected the domain .?shop\.odeh\.test.? to .?Odeh Home/u),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Imported redirects: 12 added, 3 updated, 1 skipped'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Deleted the menu .?Footer/u)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by type' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Inventory' }));
    await vi.waitFor(() => {
      const filtered = requests
        .filter((r) => String(r.body['query']).includes('activityLog'))
        .at(-1)?.body['variables'] as { filter: Record<string, unknown> };
      expect(filtered.filter).toEqual({ periodDays: 7, category: 'inventory' });
    });
    cleanup();
    stubApi({ signedIn: true });
    renderAdmin('/activity', 'ar');
    await userEvent.click(await screen.findByRole('button', { name: 'تحميل المزيد' }));
    expect(await screen.findByText(/عدّل المخزون بمقدار \W*3\W* \(تالف\)/u)).toBeInTheDocument();
  });

  it('shows the latest events on the stores page, in Arabic too', async () => {
    seedTeamForActivity();
    stubApi({ signedIn: true });
    renderAdmin('/stores');
    expect(await screen.findByRole('heading', { name: 'Recent activity' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View log' })).toHaveAttribute('href', '/activity');
    cleanup();
    stubApi({ signedIn: true });
    renderAdmin('/activity', 'ar');
    expect(
      await screen.findByText(/دعا \W*sami@odeh\.test\W* بدور \W*محاسب\W* في \W*Odeh Home/u),
    ).toBeInTheDocument();
    expect(screen.getByText('دخول فاشل · كلمة مرور خاطئة')).toBeInTheDocument();
  });
});

describe('account hub (screens 07, 08) and switchers', () => {
  // A second, archived store of the same account, and a store of another account.
  const ARCHIVED_STORE: FakeStore = {
    ...DONE_STORE,
    id: 'store-old',
    name: 'Old Outlet',
    address: 'old-outlet.zkzok.com',
    plan: 'basic',
    status: 'archived',
    archivedAt: '2026-12-01T10:00:00.000Z',
  };
  const OTHER_STORE: FakeStore = {
    ...DONE_STORE,
    id: 'store-other',
    accountId: 'account-2',
    name: 'Sister Brand',
    address: 'sister.zkzok.com',
  };

  afterEach(() => {
    fakeState.accounts = [FAKE_ACCOUNT];
    window.localStorage.clear();
  });

  it('lists the stores with status and plan, filters, switches to a list, and archives', async () => {
    seedTeamForActivity();
    const { requests } = stubApi({
      signedIn: true,
      stores: [{ ...DONE_STORE }, { ...ARCHIVED_STORE }],
    });
    renderAdmin('/stores');
    expect(await screen.findByRole('heading', { name: 'Stores', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/1 store in this account/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Odeh Home' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('$79.00')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Old Outlet' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: /Show archived \W*1/ }));
    expect(await screen.findByRole('heading', { name: 'Old Outlet' })).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: 'Search stores…' });
    await userEvent.type(search, 'outlet');
    expect(screen.queryByRole('heading', { name: 'Odeh Home' })).not.toBeInTheDocument();
    await userEvent.clear(search);

    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const row = await screen.findByRole('row', { name: /Odeh Home/ });
    await userEvent.click(within(row).getByRole('button', { name: /Actions for \W*Odeh Home/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive store' }));
    const dialog = await screen.findByRole('dialog', { name: /Archive \W*Odeh Home/ });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Archive store' }));
    expect(await screen.findByText(/Odeh Home\W* was archived/)).toBeInTheDocument();
    expect(requests.some((r) => String(r.body['query']).includes('archiveStore'))).toBe(true);
  });

  it('opens a store as the current one from its card', async () => {
    seedTeamForActivity();
    stubApi({ signedIn: true });
    renderAdmin('/stores');
    await userEvent.click(await screen.findByRole('button', { name: 'Open admin' }));
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem('zkzok.storeId')).toBe('store-done');
    const navigation = await findSidebarNavigation('Main navigation');
    expect(within(navigation).getByRole('button', { name: 'Odeh Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('sums the plans, shows each store’s renewal, and switches to yearly amounts', async () => {
    // The fixtures' trial ends on 2026-12-23: the renewal shown depends on today.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    seedTeamForActivity();
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE, status: 'trial' }] });
    renderAdmin('/subscriptions');
    expect(await screen.findByRole('heading', { name: 'Subscriptions' })).toBeInTheDocument();
    expect(screen.getByText(/1\W* of \W*1/)).toBeInTheDocument();
    expect(screen.getByText('1 on free trial')).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Odeh Home/ });
    expect(within(row).getByText('Dec 23, 2026')).toBeInTheDocument();
    expect(within(row).getByText('$79.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(within(row).getByText('$948.00')).toBeInTheDocument();
  });

  it('switches between accounts, each with its own stores', async () => {
    seedTeamForActivity();
    fakeState.accounts = [FAKE_ACCOUNT, { ...FAKE_ACCOUNT, id: 'account-2', name: 'Sister Group' }];
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE }, { ...OTHER_STORE }] });
    renderAdmin('/stores');
    expect(await screen.findByRole('heading', { name: 'Odeh Home' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch account' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sister Group' }));
    expect(await screen.findByRole('heading', { name: 'Sister Brand' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Odeh Home' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('zkzok.accountId')).toBe('account-2');
  });
});

describe('admin structure (P1-09)', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('opens the current store at /, and old section links in it', async () => {
    stubApi({
      signedIn: true,
      stores: [{ ...DONE_STORE }, { ...DONE_STORE, id: 'store-two', name: 'Second Shop' }],
    });
    window.localStorage.setItem('zkzok.storeId', 'store-two');
    renderAdmin('/');
    expect(
      await screen.findByRole('heading', { name: 'Welcome to your store' }),
    ).toBeInTheDocument();
    const nav = await findSidebarNavigation('Main navigation');
    expect(await within(nav).findByRole('link', { name: 'Home' })).toHaveAttribute(
      'href',
      '/s/store-two',
    );
    cleanup();
    stubApi({ signedIn: true });
    renderAdmin('/customers');
    const links = await findSidebarNavigation('Main navigation');
    expect(await within(links).findByRole('link', { name: 'Customers' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(links).getByRole('link', { name: 'Customers' })).toHaveAttribute(
      'href',
      '/s/store-done/customers',
    );
  });

  it('answers "not found" for an unknown or archived store, and an unknown page', async () => {
    const archived = {
      ...DONE_STORE,
      id: 'store-old',
      status: 'archived',
      archivedAt: '2026-12-01',
    };
    for (const path of ['/s/store-nope', '/s/store-old/orders', '/nowhere']) {
      stubApi({ signedIn: true, stores: [{ ...DONE_STORE }, archived] });
      renderAdmin(path);
      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
      cleanup();
    }
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE }] });
    renderAdmin('/s/store-nope', 'ar');
    expect(await screen.findByRole('heading', { name: 'الصفحة غير موجودة' })).toBeInTheDocument();
  });

  it('sends / to the stores when no store is open', async () => {
    stubApi({
      signedIn: true,
      stores: [{ ...DONE_STORE, status: 'archived', archivedAt: '2026-12-01' }],
    });
    renderAdmin('/');
    expect(await screen.findByRole('heading', { name: 'Stores', level: 1 })).toBeInTheDocument();
  });

  it('picks the saved open store, else the first open one', () => {
    const stores = [
      { id: 'a', status: 'archived' as const },
      { id: 'b', status: 'active' as const },
      { id: 'c', status: 'trial' as const },
    ];
    expect(chooseStoreHomeId(stores, 'c')).toBe('c');
    expect(chooseStoreHomeId(stores, 'a')).toBe('b');
    expect(chooseStoreHomeId(stores, null)).toBe('b');
    expect(chooseStoreHomeId([stores[0] ?? { id: 'x', status: 'archived' }], null)).toBeNull();
  });
});

describe('phone layout (Figma 213, 224b; P1-11)', () => {
  beforeEach(() => {
    fakeState.accounts = [FAKE_ACCOUNT];
    window.localStorage.clear();
  });

  // The phone's tab bar: the main navigation outside the sidebar.
  async function findPhoneTabs(name = 'Main navigation'): Promise<HTMLElement> {
    await screen.findAllByRole('navigation', { name });
    const tabs = screen.getAllByRole('navigation', { name }).find((nav) => !nav.closest('aside'));
    if (!tabs) throw new Error('no phone tab bar');
    return tabs;
  }

  it('shows the store tabs and "More", marking the open one', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/');
    const tabs = await findPhoneTabs();
    expect(await within(tabs).findByRole('link', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    for (const name of ['Orders', 'Products', 'Customers', 'More']) {
      expect(within(tabs).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(within(tabs).queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(screen.getByRole('button', { name: /Odeh Home.*Switch store/ })).toBeInTheDocument();
  });

  it('shows "Stores" and "More" while no store is open, and the account in the top bar', async () => {
    stubApi({
      signedIn: true,
      stores: [{ ...DONE_STORE, status: 'archived', archivedAt: '2026-12-01' }],
    });
    renderAdmin('/stores');
    const tabs = await findPhoneTabs();
    expect(await within(tabs).findByRole('link', { name: 'Stores' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(tabs).queryByRole('link', { name: 'Home' })).toBeNull();
    expect(
      await screen.findByRole('button', { name: /Odeh Retail.*Switch store/ }),
    ).toBeInTheDocument();
  });

  it('lists the profile, the account pages and the store settings on "More"', async () => {
    stubApi({ signedIn: true });
    renderAdmin('/more');
    expect(await screen.findByRole('heading', { name: 'More', level: 1 })).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(await within(main).findByRole('link', { name: /Rania Odeh/ })).toHaveTextContent(
      /Owner\W*·\W*Odeh Retail/,
    );
    expect(within(main).getByRole('link', { name: /Stores/ })).toHaveTextContent('1 store');
    for (const [name, href] of [
      ['Subscriptions', '/subscriptions'],
      ['Team', '/team'],
      ['Activity log', '/activity'],
      ['Settings', '/s/store-done/settings'],
    ] as const) {
      expect(within(main).getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });

  it('hides billing from a member without it, and names the role', async () => {
    fakeState.accounts = [
      {
        ...FAKE_ACCOUNT,
        isOwner: false,
        permissions: ROLE_AREAS.map((area) => ({ area, level: 'none', export: false })),
      },
    ];
    stubApi({ signedIn: true });
    renderAdmin('/more');
    const main = await screen.findByRole('main');
    expect(await within(main).findByText(/Member\W*·\W*Odeh Retail/)).toBeInTheDocument();
    expect(within(main).queryByRole('link', { name: 'Subscriptions' })).toBeNull();
  });

  it('switches theme and language from "More", and logs out', async () => {
    const { requests } = stubApi({ signedIn: true });
    renderAdmin('/more');
    await screen.findByRole('heading', { name: 'More', level: 1 });
    const before = document.documentElement.dataset['theme'];
    await userEvent.click(
      within(screen.getByRole('main')).getByRole('switch', { name: 'Dark theme' }),
    );
    expect(document.documentElement.dataset['theme']).toBe(before === 'dark' ? 'light' : 'dark');

    // Arabic is loaded on this first switch, then shown.
    await userEvent.click(screen.getByRole('button', { name: /Language/ }));
    expect(await screen.findByRole('heading', { name: 'المزيد', level: 1 })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('lang', 'ar');

    await userEvent.click(
      within(screen.getByRole('main')).getByRole('button', { name: 'تسجيل الخروج' }),
    );
    expect(await screen.findByRole('heading', { name: 'أهلًا بعودتك' })).toBeInTheDocument();
    expect(requests.some((request) => request.path === '/auth/sign-out')).toBe(true);
  });
});
