/**
 * Guest screens (Figma 01, 02, 50, 51, 52): the split auth layout and its five forms.
 * Every call goes through `auth.ts`; every text comes from the admin catalogs.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import {
  findPasswordPolicyProblems,
  type PasswordPolicyProblem,
} from '@zkzok/core/identity/password-policy';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Checkbox,
  FormField,
  Icon,
  IconButton,
  Input,
  type IconName,
} from '@zkzok/ui';
import { useEffect, useState, type ReactNode } from 'react';
import {
  readAuthErrorMessageKey,
  readSafeRedirectPath,
  requestPasswordReset,
  resetPassword,
  sendVerificationCode,
  signInWithEmail,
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

/** Rules listed under a new password, in display order. */
const PASSWORD_RULES = [
  'tooShort',
  'missingDigit',
] as const satisfies readonly PasswordPolicyProblem[];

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
  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <div className="flex flex-1 flex-col p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-heading-h5">
            <Icon name="store" size={20} />
            {t('admin.appName')}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-body-small text-muted-foreground">
              {t(onSignIn ? 'admin.auth.signIn.newHere' : 'admin.auth.signUp.haveAccount')}
            </span>
            <Button variant="outline" asChild>
              <Link to={onSignIn ? '/sign-up' : '/sign-in'}>
                {t(onSignIn ? 'admin.auth.signIn.createAccount' : 'admin.auth.signUp.signIn')}
              </Link>
            </Button>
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

/** Props of `AuthHeading`. */
interface AuthHeadingProps {
  readonly title: string;
  readonly description: ReactNode;
}

/**
 * Title and description of a guest form; the title is the page's main heading.
 *
 * @param props - Title and description.
 * @returns The heading block.
 */
function AuthHeading({ title, description }: AuthHeadingProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-heading-h3">{title}</h1>
      <p className="text-body-default text-muted-foreground">{description}</p>
    </div>
  );
}

/**
 * Shows why the last request failed, announced to assistive technology.
 *
 * @param props - What the request threw, if anything.
 * @returns The alert, or nothing.
 * @see readAuthErrorMessageKey - the message.
 */
function AuthErrorAlert({ error }: { readonly error: unknown }): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  if (!error) return null;
  return (
    <Alert variant="destructive" title={t('admin.auth.error.title')} role="alert">
      {t(readAuthErrorMessageKey(error))}
    </Alert>
  );
}

/** Props of `PasswordInput`. */
interface PasswordInputProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: 'current-password' | 'new-password';
}

/**
 * A password field with a show/hide button at its end. Used inside a `FormField`.
 *
 * @param props - Value, change handler and autocomplete hint.
 * @returns The input and its toggle.
 */
function PasswordInput({ value, onChange, autoComplete }: PasswordInputProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        type={visible ? 'text' : 'password'}
        value={value}
        required
        autoComplete={autoComplete}
        className="pe-10"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <IconButton
        type="button"
        icon="eye"
        size="sm"
        label={t(visible ? 'admin.auth.hidePassword' : 'admin.auth.showPassword')}
        aria-pressed={visible}
        className="absolute end-1 top-1/2 -translate-y-1/2"
        onClick={() => {
          setVisible((shown) => !shown);
        }}
      />
    </div>
  );
}

/**
 * The strength rules under a new password, each ticked as soon as it is met.
 *
 * @param props - The password being typed.
 * @returns The rule list.
 * @see findPasswordPolicyProblems - the same rules the server enforces.
 */
function PasswordRules({ password }: { readonly password: string }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const problems = findPasswordPolicyProblems(password);
  return (
    <ul className="flex flex-col gap-1 text-body-small">
      {PASSWORD_RULES.map((rule) => {
        const met = password.length > 0 && !problems.includes(rule);
        return (
          <li
            key={rule}
            className={
              met
                ? 'flex items-center gap-2 text-success'
                : 'flex items-center gap-2 text-muted-foreground'
            }
          >
            <Icon name={met ? 'ccheck' : 'circle'} size={14} />
            {t(`admin.auth.password.${rule}`)}
          </li>
        );
      })}
    </ul>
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      await navigate({ to: readSafeRedirectPath(search.redirect) });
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
  return (
    <>
      <AuthHeading
        title={t('admin.auth.signIn.title')}
        description={t('admin.auth.signIn.description')}
      />
      {search.reset === 1 && (
        <Alert variant="success" title={t('admin.auth.signIn.passwordChanged')} role="status" />
      )}
      <AuthErrorAlert error={signIn.error} />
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
 * Screen 01: create an account; then the code screen.
 *
 * @returns The page.
 */
export function SignUpPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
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
          <Input
            value={code}
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            dir="ltr"
            className="text-center tracking-[0.5em]"
            onChange={(event) => {
              setCode(event.target.value.replaceAll(/\D/g, ''));
            }}
          />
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
