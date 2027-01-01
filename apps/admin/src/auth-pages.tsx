/**
 * Guest screens (Figma 01, 02, 50, 51, 52): the split auth layout and its five forms.
 * Every call goes through `auth.ts`; every text comes from the admin catalogs.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { findPasswordPolicyProblems } from '@zkzok/core/identity/password-policy';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button, Checkbox, FormField, Icon, Input, type IconName } from '@zkzok/ui';
import { readSafeRedirectPath } from '@zkzok/ui/paths';
import { useEffect, useState } from 'react';
import {
  AuthErrorAlert,
  AuthHeading,
  CodeInput,
  PasswordInput,
  PasswordRules,
} from './auth-parts.tsx';
import {
  requestPasswordReset,
  resetPassword,
  sendVerificationCode,
  isPasskeySupported,
  signInWithEmail,
  signInWithPasskey,
  signUpWithEmail,
  verifyEmailCode,
  AuthRequestError,
} from './auth.ts';
import type { AdminCatalog } from './messages.ts';
import { readResetPasswordSearch, readSignInSearch, readVerifyEmailSearch } from './search.ts';
import { SESSION_QUERY_KEY } from './session.ts';

/** Seconds before "Resend code" can be used again (screen 02). */
const RESEND_COOLDOWN_SECONDS = 60;

/** Points on the brand panel (Figma: icon + line). */
const BRAND_POINTS = [
  { icon: 'store', label: 'admin.auth.brand.stores' },
  { icon: 'shield', label: 'admin.auth.brand.security' },
  { icon: 'sparkles', label: 'admin.auth.brand.assistant' },
] as const satisfies readonly { icon: IconName; label: keyof AdminCatalog }[];

/**
 * The split layout of every guest screen: brand and switches on top, the form centred,
 * and the dark brand panel at the end (hidden on narrow screens).
 *
 * @returns The layout around the current guest route.
 */
export function AuthLayout(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n<AdminCatalog>();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const otherLocale = locale === 'ar' ? 'en' : 'ar';
  const onSignIn = pathname === '/sign-in';
  // Figma 54: the second step offers "Use another account" instead.
  const onChallenge = pathname === '/two-factor';
  // Figma 55: the invitation page leads the visitor itself (join, sign in, or sign out).
  const onInvite = pathname.startsWith('/invite/');
  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <div className="flex flex-1 flex-col p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-heading-h5">
            <Icon name="store" size={20} />
            {t('admin.appName')}
          </span>
          <div className="flex items-center gap-2">
            {onInvite ? null : onChallenge ? (
              <Button variant="ghost" asChild>
                <Link to="/sign-in">{t('admin.auth.twoFactor.otherAccount')}</Link>
              </Button>
            ) : (
              <>
                <span className="text-body-small text-muted-foreground">
                  {t(onSignIn ? 'admin.auth.signIn.newHere' : 'admin.auth.signUp.haveAccount')}
                </span>
                <Button variant="outline" asChild>
                  <Link to={onSignIn ? '/sign-up' : '/sign-in'}>
                    {t(onSignIn ? 'admin.auth.signIn.createAccount' : 'admin.auth.signUp.signIn')}
                  </Link>
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              icon="languages"
              lang={otherLocale}
              onClick={() => {
                setLocale(otherLocale);
              }}
            >
              {t('admin.otherLanguage')}
            </Button>
          </div>
        </header>
        <main className="flex flex-1 items-center justify-center py-10">
          <div className="flex w-full max-w-sm flex-col gap-6">
            <Outlet />
          </div>
        </main>
      </div>
      <aside className="hidden w-[46%] flex-col gap-3 bg-foreground p-8 text-background lg:flex">
        <ul className="flex flex-col gap-3">
          {BRAND_POINTS.map((point) => (
            <li key={point.icon} className="flex items-center gap-2 text-body-small">
              <Icon name={point.icon} size={16} />
              {t(point.label)}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

/**
 * Screen 50: log in. An unconfirmed account goes to the code screen (a new code is sent).
 *
 * @returns The page.
 */
export function SignInPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const search = readSignInSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const signIn = useMutation({
    mutationFn: () => signInWithEmail({ email, password, rememberMe }),
    onSuccess: async ({ twoFactorRequired }) => {
      const redirect = readSafeRedirectPath(search.redirect);
      if (twoFactorRequired) {
        await navigate({ to: '/two-factor', search: { redirect } });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      await navigate({ to: redirect });
    },
    onError: async (error) => {
      if (error instanceof AuthRequestError && error.code === 'EMAIL_NOT_VERIFIED') {
        await navigate({ to: '/verify-email', search: { email } });
      }
    },
  });
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    signIn.mutate();
  };
  const passkey = useMutation({
    mutationFn: signInWithPasskey,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      await navigate({ to: readSafeRedirectPath(search.redirect) });
    },
  });
  const passkeySupported = isPasskeySupported();
  return (
    <>
      <AuthHeading
        title={t('admin.auth.signIn.title')}
        description={t('admin.auth.signIn.description')}
      />
      {search.reset === 1 && (
        <Alert variant="success" title={t('admin.auth.signIn.passwordChanged')} role="status" />
      )}
      <AuthErrorAlert error={signIn.error ?? passkey.error} />
      {/* Figma 50b: passkey first, then "or with email". */}
      {passkeySupported && (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            icon="key"
            className="w-full"
            disabled={passkey.isPending}
            onClick={() => {
              signIn.reset();
              passkey.mutate();
            }}
          >
            {t('admin.auth.passkey.signIn')}
          </Button>
          <p className="text-body-small text-muted-foreground">{t('admin.auth.passkey.hint')}</p>
          <div className="flex items-center gap-3 text-body-small text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            {t('admin.auth.orWithEmail')}
            <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      )}
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate={false}>
        <FormField label={t('admin.auth.email')}>
          <Input
            type="email"
            value={email}
            required
            autoComplete="email"
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
        </FormField>
        {/* Figma 50: "Forgot password?" sits at the end of the password label row. */}
        <div className="relative">
          <FormField label={t('admin.auth.password')}>
            <PasswordInput
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          </FormField>
          <Link
            to="/forgot-password"
            className="absolute end-0 top-0 text-body-small text-foreground underline-offset-4 hover:underline"
          >
            {t('admin.auth.signIn.forgot')}
          </Link>
        </div>
        <Checkbox
          label={t('admin.auth.signIn.remember')}
          checked={rememberMe}
          onCheckedChange={(checked) => {
            setRememberMe(checked === true);
          }}
        />
        <Button type="submit" className="self-start" disabled={signIn.isPending}>
          {t('admin.auth.signIn.submit')}
        </Button>
      </form>
    </>
  );
}

/**
 * Screen 01: create an account; then the code screen. The email may come filled in from the
 * platform site's sign-up form (`?email=`, P5-13).
 *
 * @returns The page.
 */
export function SignUpPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState(
    () => new URLSearchParams(window.location.search).get('email') ?? '',
  );
  const [password, setPassword] = useState('');
  const signUp = useMutation({
    mutationFn: () => signUpWithEmail({ name, email, password }),
    onSuccess: () => navigate({ to: '/verify-email', search: { email } }),
  });
  const weak = findPasswordPolicyProblems(password).length > 0;
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    if (!weak) signUp.mutate();
  };
  return (
    <>
      <AuthHeading
        title={t('admin.auth.signUp.title')}
        description={t('admin.auth.signUp.description')}
      />
      <AuthErrorAlert error={signUp.error} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField label={t('admin.auth.name')}>
          <Input
            value={name}
            required
            autoComplete="name"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </FormField>
        <FormField label={t('admin.auth.workEmail')}>
          <Input
            type="email"
            value={email}
            required
            autoComplete="email"
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
        </FormField>
        <FormField label={t('admin.auth.password')}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" />
        </FormField>
        <PasswordRules password={password} />
        <Button type="submit" className="self-start" disabled={signUp.isPending}>
          {t('admin.auth.signUp.submit')}
        </Button>
      </form>
    </>
  );
}

/**
 * Counts down from `seconds` to zero, one step per second.
 *
 * @param seconds - Where to start; changing it restarts the count.
 * @returns The seconds left and a function to start over.
 */
function useCountdown(seconds: number): readonly [number, () => void] {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => {
      setLeft(left - 1);
    }, 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [left]);
  return [
    left,
    () => {
      setLeft(seconds);
    },
  ] as const;
}

/**
 * Screen 02: enter the 6-digit code; success signs in and opens the admin.
 *
 * @returns The page.
 */
export function VerifyEmailPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { email } = readVerifyEmailSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [secondsLeft, resetCountdown] = useCountdown(RESEND_COOLDOWN_SECONDS);
  const verify = useMutation({
    mutationFn: () => verifyEmailCode(email ?? '', code),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      await navigate({ to: '/' });
    },
  });
  const resend = useMutation({
    mutationFn: () => sendVerificationCode(email ?? ''),
    onSuccess: () => {
      resetCountdown();
      verify.reset();
    },
  });
  if (!email) {
    return (
      <Alert variant="warning" title={t('admin.auth.verify.missingEmail')}>
        <Link to="/sign-up">{t('admin.auth.signIn.createAccount')}</Link>
      </Alert>
    );
  }
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    verify.mutate();
  };
  return (
    <>
      <AuthHeading
        title={t('admin.auth.verify.title')}
        description={t('admin.auth.verify.description', { email })}
      />
      {resend.isSuccess && (
        <Alert variant="success" title={t('admin.auth.verify.resent')} role="status" />
      )}
      <AuthErrorAlert error={verify.error ?? resend.error} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField label={t('admin.auth.verify.code')}>
          <CodeInput value={code} onChange={setCode} />
        </FormField>
        <Button
          type="submit"
          className="self-start"
          disabled={verify.isPending || code.length !== 6}
        >
          {t('admin.auth.verify.submit')}
        </Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 text-body-small">
        <Button
          variant="ghost"
          className="h-auto px-0 hover:bg-transparent"
          disabled={secondsLeft > 0 || resend.isPending}
          onClick={() => {
            resend.mutate();
          }}
        >
          {secondsLeft > 0
            ? t('admin.auth.verify.resendIn', { seconds: secondsLeft })
            : t('admin.auth.verify.resend')}
        </Button>
        <Link to="/sign-up" className="text-foreground underline-offset-4 hover:underline">
          {t('admin.auth.verify.changeEmail')}
        </Link>
      </div>
    </>
  );
}

/**
 * Screen 51: ask for a reset link. The same confirmation shows whether or not the address
 * has an account.
 *
 * @returns The page.
 */
export function ForgotPasswordPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [email, setEmail] = useState('');
  const request = useMutation({ mutationFn: () => requestPasswordReset(email) });
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    request.mutate();
  };
  return (
    <>
      <AuthHeading
        title={t('admin.auth.forgot.title')}
        description={t('admin.auth.forgot.description')}
      />
      {request.isSuccess && (
        <Alert variant="success" title={t('admin.auth.forgot.sent')} role="status" />
      )}
      <AuthErrorAlert error={request.error} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField label={t('admin.auth.email')}>
          <Input
            type="email"
            value={email}
            required
            autoComplete="email"
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
        </FormField>
        <Button type="submit" className="self-start" disabled={request.isPending}>
          {t('admin.auth.forgot.submit')}
        </Button>
      </form>
      <Link
        to="/sign-in"
        className="text-body-small text-foreground underline-offset-4 hover:underline"
      >
        {t('admin.auth.forgot.back')}
      </Link>
    </>
  );
}

/**
 * Screen 52: choose a new password from the emailed link; then log in again.
 *
 * @returns The page.
 */
export function ResetPasswordPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { token } = readResetPasswordSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({
    mutationFn: () => resetPassword(token ?? '', password),
    onSuccess: () => navigate({ to: '/sign-in', search: { reset: 1 } }),
  });
  if (!token) {
    return (
      <Alert variant="destructive" title={t('admin.auth.reset.missingToken')}>
        <Link to="/forgot-password">{t('admin.auth.forgot.submit')}</Link>
      </Alert>
    );
  }
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault();
    const differs = password !== confirmation;
    setMismatch(differs);
    if (!differs && findPasswordPolicyProblems(password).length === 0) reset.mutate();
  };
  return (
    <>
      <AuthHeading
        title={t('admin.auth.reset.title')}
        description={t('admin.auth.reset.description')}
      />
      <AuthErrorAlert error={reset.error} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField label={t('admin.auth.reset.newPassword')}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" />
        </FormField>
        <PasswordRules password={password} />
        <FormField
          label={t('admin.auth.reset.confirm')}
          {...(mismatch ? { error: t('admin.auth.reset.mismatch') } : {})}
        >
          <PasswordInput
            value={confirmation}
            onChange={setConfirmation}
            autoComplete="new-password"
          />
        </FormField>
        <Button type="submit" className="self-start" disabled={reset.isPending}>
          {t('admin.auth.reset.submit')}
        </Button>
      </form>
    </>
  );
}
