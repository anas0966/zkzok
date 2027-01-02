/**
 * Better Auth set up for zkzok (ADR-0012): email + password with a 6-digit email code,
 * password reset by link, sessions in PostgreSQL, rate limits in a shared store, emails in
 * the user's language, and no personal data in logs.
 * @module identity
 */
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { expo } from '@better-auth/expo';
import { passkey } from '@better-auth/passkey';
import {
  DEFAULT_LOCALE,
  parseAcceptLanguage,
  resolveLocale,
  type SupportedLocale,
} from '@zkzok/i18n';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { emailOTP, haveIBeenPwned, twoFactor } from 'better-auth/plugins';
import { and, eq, like } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Mailer } from '../mail/index.ts';
import { renderIdentityEmail, type IdentityEmail } from './emails.ts';
import {
  INVITATION_SIGN_UP_PATH,
  createInvitationSignUpPlugin,
  type ReadInvitedEmail,
} from './invitation-sign-up.ts';
import { createPasskeyListPlugin } from './passkey-list.ts';
import { TOTP_VERIFY_PATH, refuseReusedTotpCode, recordUsedTotpCode } from './totp-replay.ts';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  findPasswordPolicyProblems,
} from './password-policy.ts';
import {
  authAccounts,
  authPasskeys,
  authSessions,
  authTwoFactors,
  authVerifications,
  users,
} from './schema.ts';

/** Where Better Auth answers, relative to the API root (`/api/auth` through the proxy). */
export const IDENTITY_BASE_PATH = '/auth';

/** Request header the API sets to the client's address; any client-sent value is replaced. */
export const CLIENT_IP_HEADER = 'x-zkzok-client-ip';

/**
 * The merchant phone app's origin (its URL scheme, `apps/mobile/app.json`; P6-02, ADR-0037).
 * A native app has no browser origin: it names this one in `expo-origin`, which the Expo
 * plugin turns into `Origin` so the usual check holds; any other is refused.
 */
export const MOBILE_APP_ORIGIN = 'zkzok://';

/** Lifetime of the email code (screen 02): 10 minutes. */
export const EMAIL_CODE_TTL_SECONDS = 600;

/** Lifetime of the password-reset link (screen 51): 30 minutes. */
export const PASSWORD_RESET_TTL_SECONDS = 1800;

/** Lifetime of a remembered session: 30 days. */
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Backup codes issued at setup and on regeneration (screen 53, step 2). */
export const BACKUP_CODE_COUNT = 10;

/** Wrong guesses allowed for one email code before it is void. */
const EMAIL_CODE_ATTEMPTS = 3;

/** HTTP routes the API exposes; every other Better Auth endpoint stays unreachable. */
export const IDENTITY_HTTP_ROUTES = [
  { method: 'POST', path: '/sign-up/email' },
  { method: 'POST', path: '/sign-in/email' },
  { method: 'POST', path: '/sign-out' },
  { method: 'GET', path: '/get-session' },
  { method: 'POST', path: '/email-otp/send-verification-otp' },
  { method: 'POST', path: '/email-otp/verify-email' },
  { method: 'POST', path: '/request-password-reset' },
  { method: 'POST', path: '/reset-password' },
  { method: 'POST', path: '/two-factor/enable' },
  { method: 'POST', path: '/two-factor/verify-totp' },
  { method: 'POST', path: '/two-factor/verify-backup-code' },
  { method: 'POST', path: '/two-factor/generate-backup-codes' },
  { method: 'POST', path: '/two-factor/disable' },
  { method: 'GET', path: '/passkey/generate-register-options' },
  { method: 'POST', path: '/passkey/verify-registration' },
  { method: 'GET', path: '/passkey/generate-authenticate-options' },
  { method: 'POST', path: '/passkey/verify-authentication' },
  { method: 'GET', path: '/passkey/list' },
  { method: 'POST', path: '/passkey/update-passkey' },
  { method: 'POST', path: '/passkey/delete-passkey' },
  { method: 'POST', path: '/invitation/sign-up' },
] as const satisfies readonly { method: 'GET' | 'POST'; path: string }[];

/** Endpoints that would bypass the flows above (passwordless sign-in, code-based reset…). */
const DISABLED_PATHS = [
  '/sign-in/email-otp',
  '/email-otp/check-verification-otp',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
  '/email-otp/reset-password',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
  '/reset-password/:token',
  '/send-verification-email',
  '/verify-email',
  '/sign-in/social',
  '/link-social',
  // Codes by email/SMS are deferred (phase 1 decision); the secret is shown once, at setup.
  '/two-factor/send-otp',
  '/two-factor/verify-otp',
  '/two-factor/get-totp-uri',
  // Returns key material and no "last used"; `/passkey/list` replaces it.
  '/passkey/list-user-passkeys',
];

/** Endpoints whose body carries a new password that must meet the policy. */
const PASSWORD_PATHS = new Set([
  '/sign-up/email',
  '/reset-password',
  '/change-password',
  INVITATION_SIGN_UP_PATH,
]);

/** Stricter per-address limits on endpoints worth guessing or flooding (window in seconds). */
const RATE_LIMIT_RULES = {
  '/sign-up/email': { window: 60, max: 5 },
  '/sign-in/email': { window: 60, max: 10 },
  [INVITATION_SIGN_UP_PATH]: { window: 60, max: 5 },
  '/request-password-reset': { window: 60, max: 3 },
  '/reset-password': { window: 60, max: 5 },
  '/email-otp/send-verification-otp': { window: 60, max: 3 },
  '/email-otp/verify-email': { window: 60, max: 10 },
  '/two-factor/verify-totp': { window: 60, max: 10 },
  '/two-factor/verify-backup-code': { window: 60, max: 5 },
  '/two-factor/enable': { window: 60, max: 5 },
  '/two-factor/disable': { window: 60, max: 5 },
  '/two-factor/generate-backup-codes': { window: 60, max: 5 },
  '/passkey/generate-authenticate-options': { window: 60, max: 20 },
  '/passkey/verify-authentication': { window: 60, max: 10 },
  '/passkey/verify-registration': { window: 60, max: 10 },
};

/** How Better Auth names a password-reset link in the verification table. */
const RESET_LINK_PREFIX = 'reset-password:';

/** Code an `APIError` carries when the new password breaks the policy. */
export const PASSWORD_POLICY_ERROR_CODE = 'PASSWORD_POLICY_VIOLATION';

/** The two levels Better Auth may log through; lower levels are dropped (they can hold emails). */
export interface IdentityLogger {
  warn(message: string): void;
  error(message: string): void;
}

/** A store that counts requests atomically (Valkey in the API). */
export type IdentityRateLimitStorage = NonNullable<
  NonNullable<BetterAuthOptions['rateLimit']>['customStorage']
>;

/** Security events identity reports (the audit log records them on the person's accounts). */
export const IDENTITY_SECURITY_EVENTS = [
  'signInFailed',
  'passwordReset',
  'twoFactorEnabled',
  'twoFactorDisabled',
  'passkeyAdded',
  'passkeyRemoved',
] as const;

/** One security event. */
export interface IdentitySecurityEvent {
  readonly userId: string;
  readonly kind: (typeof IDENTITY_SECURITY_EVENTS)[number];
  /** The client's address as the API received it, or `null`. */
  readonly ip: string | null;
}

/** Successful calls that are security events, by path (the session's user is the subject). */
const SECURITY_EVENT_PATHS: Readonly<Record<string, IdentitySecurityEvent['kind']>> = {
  '/two-factor/disable': 'twoFactorDisabled',
  '/passkey/verify-registration': 'passkeyAdded',
  '/passkey/delete-passkey': 'passkeyRemoved',
};

/** What `createIdentityAuth` needs. */
export interface IdentityAuthOptions {
  /** Drizzle over the app role. */
  readonly database: PostgresJsDatabase;
  /** Signs cookies and tokens; at least 32 random characters. */
  readonly secret: string;
  /** Public origin of the admin, e.g. `https://admin.zkzok.com`. */
  readonly appUrl: string;
  /**
   * Public origin of the platform admin (ADR-0029), e.g. `https://ops.zkzok.com`: trusted too,
   * and passkeys work there. Omitted where it is not served.
   */
  readonly platformUrl?: string | undefined;
  /**
   * The passkeys' relying party (ADR-0029): the parent domain both admins share, e.g.
   * `zkzok.com`. Defaults to the admin's host.
   */
  readonly passkeyRpId?: string | undefined;
  /** Sends the identity emails. */
  readonly mailer: Mailer;
  /** Shared counter for rate limits. */
  readonly rateLimitStorage: IdentityRateLimitStorage;
  /** Refuse passwords found in breaches (haveibeenpwned, k-anonymity). Off in tests. */
  readonly checkLeakedPasswords: boolean;
  /** Receives warnings and errors only. */
  readonly logger: IdentityLogger;
  /** Resolves a team invitation link to its address (team module), for `/invitation/sign-up`. */
  readonly readInvitedEmail: ReadInvitedEmail;
  /** Receives security events (the API records them in the audit log). Failures are logged. */
  readonly recordSecurityEvent: (event: IdentitySecurityEvent) => Promise<void>;
}

/**
 * Picks the email language from the request (the admin sends its chosen language).
 *
 * @param request - The incoming request, when there is one.
 * @returns The language, Arabic by default.
 */
function readRequestLocale(request: Request | undefined): SupportedLocale {
  const header = request?.headers.get('accept-language');
  return header ? resolveLocale(parseAcceptLanguage(header)) : DEFAULT_LOCALE;
}

/**
 * Narrows a stored language to a supported one.
 *
 * @param value - `users.locale`, possibly missing.
 * @returns The language, Arabic by default.
 */
function readUserLocale(value: unknown): SupportedLocale {
  return typeof value === 'string' ? resolveLocale([value]) : DEFAULT_LOCALE;
}

/**
 * Builds the Better Auth instance (kept separate so its inferred type can be exported).
 *
 * @param options - See `IdentityAuthOptions`.
 * @returns The Better Auth instance.
 */
function buildIdentityAuth(options: IdentityAuthOptions): IdentityAuth {
  const {
    database,
    secret,
    appUrl,
    platformUrl,
    passkeyRpId,
    mailer,
    rateLimitStorage,
    checkLeakedPasswords,
    logger,
    readInvitedEmail,
    recordSecurityEvent,
  } = options;

  /**
   * Reports a security event without delaying or failing the response.
   *
   * @param userId - Whom it concerns.
   * @param kind - What happened.
   * @param request - The request, for the client's address.
   * @returns Nothing; reporting continues in the background.
   */
  const reportSecurityEvent = (
    userId: string,
    kind: IdentitySecurityEvent['kind'],
    request: Request | undefined,
  ): void => {
    const ip = request?.headers.get(CLIENT_IP_HEADER) ?? null;
    recordSecurityEvent({ userId, kind, ip }).catch((error: unknown) => {
      logger.error(`security event "${kind}" failed: ${String(error)}`);
    });
  };

  /**
   * Sends an identity email without delaying the response (equal timing whether or not the
   * address exists). Failures are logged without the address.
   *
   * @param to - Recipient.
   * @param email - Which email and its values.
   * @param locale - Its language.
   * @returns Nothing; sending continues in the background.
   */
  const sendIdentityEmail = (to: string, email: IdentityEmail, locale: SupportedLocale): void => {
    const rendered = renderIdentityEmail(email, locale);
    mailer.sendMail({ to, ...rendered }).catch((error: unknown) => {
      logger.error(`identity email "${email.kind}" failed: ${String(error)}`);
    });
  };

  const instance = betterAuth({
    appName: 'zkzok',
    secret,
    baseURL: appUrl,
    basePath: IDENTITY_BASE_PATH,
    trustedOrigins: [appUrl, ...(platformUrl ? [platformUrl] : []), MOBILE_APP_ORIGIN],
    telemetry: { enabled: false },
    logger: {
      level: 'warn',
      log: (level, message) => {
        if (level === 'error') logger.error(message);
        else if (level === 'warn') logger.warn(message);
      },
    },
    database: drizzleAdapter(database, {
      provider: 'pg',
      schema: {
        users,
        auth_sessions: authSessions,
        auth_accounts: authAccounts,
        auth_verifications: authVerifications,
        auth_two_factors: authTwoFactors,
        auth_passkeys: authPasskeys,
      },
    }),
    user: {
      modelName: 'users',
      additionalFields: {
        locale: { type: 'string', required: false, input: false, defaultValue: DEFAULT_LOCALE },
      },
    },
    // "Keep me logged in for 30 days" (screen 50); unticked, the cookie ends with the browser.
    session: {
      modelName: 'auth_sessions',
      expiresIn: SESSION_TTL_SECONDS,
      // How the session signed in (ADR-0029): `passkey` opens the platform admin.
      additionalFields: { signInMethod: { type: 'string', required: false, input: false } },
    },
    account: { modelName: 'auth_accounts', fields: { accountId: 'providerAccountId' } },
    verification: { modelName: 'auth_verifications' },
    disabledPaths: DISABLED_PATHS,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      // The policy counts code points; Better Auth counts UTF-16 units, up to two per point.
      maxPasswordLength: PASSWORD_MAX_LENGTH * 2,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }, request) => {
        reportSecurityEvent(user.id, 'passwordReset', request);
        // Better Auth voids only the link that was used; older emails would still work (P1-10).
        await database
          .delete(authVerifications)
          .where(
            and(
              like(authVerifications.identifier, `${RESET_LINK_PREFIX}%`),
              eq(authVerifications.value, user.id),
            ),
          );
      },
      sendResetPassword: async ({ user, token }) => {
        const url = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
        sendIdentityEmail(
          user.email,
          {
            kind: 'passwordReset',
            name: user.name,
            url,
            expiresInMinutes: PASSWORD_RESET_TTL_SECONDS / 60,
          },
          readUserLocale((user as { locale?: unknown }).locale),
        );
        await Promise.resolve();
      },
      onExistingUserSignUp: async ({ user }) => {
        sendIdentityEmail(
          user.email,
          { kind: 'existingAccount', name: user.name, url: `${appUrl}/sign-in` },
          readUserLocale((user as { locale?: unknown }).locale),
        );
        await Promise.resolve();
      },
    },
    emailVerification: { autoSignInAfterVerification: true, sendOnSignIn: true },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: EMAIL_CODE_TTL_SECONDS,
        allowedAttempts: EMAIL_CODE_ATTEMPTS,
        storeOTP: 'hashed',
        sendVerificationOnSignUp: true,
        overrideDefaultEmailVerification: true,
        sendVerificationOTP: async ({ email, otp, type }, context) => {
          if (type !== 'email-verification') return;
          sendIdentityEmail(
            email,
            { kind: 'verification', code: otp, expiresInMinutes: EMAIL_CODE_TTL_SECONDS / 60 },
            readRequestLocale(context?.request),
          );
          await Promise.resolve();
        },
      }),
      haveIBeenPwned({
        enabled: checkLeakedPasswords,
        paths: ['/sign-up/email', '/change-password', '/reset-password', INVITATION_SIGN_UP_PATH],
      }),
      twoFactor({
        issuer: 'zkzok',
        twoFactorTable: 'auth_two_factors',
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: BACKUP_CODE_COUNT, length: 10, storeBackupCodes: 'encrypted' },
        trustDeviceMaxAge: SESSION_TTL_SECONDS,
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
      }),
      // Passkeys must be discoverable (sign in without typing the email) and confirmed by a
      // fingerprint, face or device PIN, so one alone counts as two factors (P1-03).
      passkey({
        rpID: passkeyRpId ?? new URL(appUrl).hostname,
        rpName: 'zkzok',
        origin: platformUrl ? [appUrl, platformUrl] : appUrl,
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        schema: { passkey: { modelName: 'auth_passkeys' } },
      }),
      createPasskeyListPlugin(database),
      // The phone app (P6-02): its `expo-origin` header stands for the origin it cannot send.
      expo(),
      createInvitationSignUpPlugin(readInvitedEmail),
    ],
    hooks: {
      after: createAuthMiddleware(async (context) => {
        const failed = isAPIError(context.context.returned);
        const body = (context.body ?? {}) as Record<string, unknown>;
        // A wrong password for an existing account (unknown addresses leave no trace).
        if (context.path === '/sign-in/email' && failed) {
          const email = typeof body['email'] === 'string' ? body['email'] : '';
          const user = email ? await context.context.internalAdapter.findUserByEmail(email) : null;
          if (user) reportSecurityEvent(user.user.id, 'signInFailed', context.request);
          return;
        }
        if (failed) return;
        if (context.path === TOTP_VERIFY_PATH) {
          const codeUserId =
            context.context.newSession?.user.id ?? context.context.session?.user.id;
          if (codeUserId) await recordUsedTotpCode(context, codeUserId);
        }
        const sessionUser = context.context.session?.user as
          { id: string; twoFactorEnabled?: unknown } | undefined;
        // The first code confirmed with a session turns two-factor on (a sign-in has none).
        if (
          context.path === TOTP_VERIFY_PATH &&
          sessionUser &&
          sessionUser.twoFactorEnabled !== true
        ) {
          reportSecurityEvent(sessionUser.id, 'twoFactorEnabled', context.request);
        }
        const kind = SECURITY_EVENT_PATHS[context.path];
        if (kind && sessionUser) reportSecurityEvent(sessionUser.id, kind, context.request);
        // Records when a passkey was last used (screen 84b); Better Auth keeps no such field.
        if (context.path !== '/passkey/verify-authentication') return;
        const userId = context.context.newSession?.user.id;
        const credentialId = (body as { response?: { id?: unknown } }).response?.id;
        const sessionToken = context.context.newSession?.session.token;
        if (sessionToken) {
          await database
            .update(authSessions)
            .set({ signInMethod: 'passkey' })
            .where(eq(authSessions.token, sessionToken));
        }
        if (!userId || typeof credentialId !== 'string') return;
        await database
          .update(authPasskeys)
          .set({ lastUsedAt: new Date() })
          .where(and(eq(authPasskeys.userId, userId), eq(authPasskeys.credentialID, credentialId)));
      }),
      before: createAuthMiddleware(async (context) => {
        const body = (context.body ?? {}) as Record<string, unknown>;
        if (
          context.path === '/email-otp/send-verification-otp' &&
          body['type'] !== 'email-verification'
        ) {
          throw new APIError('BAD_REQUEST', {
            code: 'UNSUPPORTED_OTP_TYPE',
            message: 'Unsupported code type',
          });
        }
        if (context.path === TOTP_VERIFY_PATH) await refuseReusedTotpCode(context);
        if (!PASSWORD_PATHS.has(context.path)) return;
        const password = body['newPassword'] ?? body['password'];
        const problems = typeof password === 'string' ? findPasswordPolicyProblems(password) : [];
        if (problems.length > 0) {
          throw new APIError('BAD_REQUEST', {
            code: PASSWORD_POLICY_ERROR_CODE,
            message: problems.join(','),
          });
        }
        await Promise.resolve();
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            await Promise.resolve();
            // eslint-disable-next-line id-denylist -- the key Better Auth's hook contract requires.
            return { data: { ...user, locale: readRequestLocale(context?.request) } };
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: RATE_LIMIT_RULES,
      customStorage: rateLimitStorage,
    },
    advanced: {
      // Better Auth turns the origin (CSRF) check off when NODE_ENV=test; keep it on everywhere.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      cookiePrefix: 'zkzok',
      useSecureCookies: appUrl.startsWith('https://'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      database: { generateId: false },
    },
  });
  /**
   * Reads the signed-in person from a request's cookies.
   *
   * @param headers - The request headers.
   * @param passkeyOnly - Only a session signed in with a passkey counts (ADR-0029).
   * @returns The person, or `null`.
   */
  const readSignedInUser = async (
    headers: Headers,
    passkeyOnly: boolean,
  ): Promise<SignedInUser | null> => {
    const session = await instance.api.getSession({ headers });
    if (!session) return null;
    const { signInMethod } = session.session as { signInMethod?: unknown };
    if (passkeyOnly && signInMethod !== 'passkey') return null;
    const user = session.user as { id: string; name: string; email: string; locale?: unknown };
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      locale: readUserLocale(user.locale),
    };
  };
  return {
    handler: instance.handler,
    options: instance.options,
    readSession: (headers) => readSignedInUser(headers, false),
    readPasskeySession: (headers) => readSignedInUser(headers, true),
  };
}

/**
 * What the rest of the code uses of the identity service: the HTTP handler and the resolved
 * options. Kept narrow so Better Auth's internal types do not leak into the API.
 */
export interface IdentityAuth {
  /** Answers one request to `/auth/*`. */
  readonly handler: (request: Request) => Promise<Response>;
  /** The options in force (telemetry, rate limits…), for checks and tests. */
  readonly options: BetterAuthOptions;
  /**
   * Reads who is signed in from a request's cookies (GraphQL context).
   *
   * @param headers - The request headers.
   * @returns The signed-in person, or `null`.
   */
  readonly readSession: (headers: Headers) => Promise<SignedInUser | null>;
  /**
   * Reads who is signed in, only when the session signed in with a passkey (the platform
   * admin, ADR-0029).
   *
   * @param headers - The request headers.
   * @returns The signed-in person, or `null` for none or another sign-in method.
   */
  readonly readPasskeySession: (headers: Headers) => Promise<SignedInUser | null>;
}

/** The signed-in person, as other modules see them. */
export interface SignedInUser {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  /** Language of their emails. */
  readonly locale: SupportedLocale;
}

/**
 * Creates the identity service: Better Auth configured per ADR-0012.
 *
 * @param options - Database, secret, admin origin, mailer, rate-limit store, leak check, logger.
 * @returns The Better Auth instance.
 * @see renderIdentityEmail - the emails it sends.
 * @see findPasswordPolicyProblems - the password rule it enforces.
 * @see registerAuthRoutes - exposes `IDENTITY_HTTP_ROUTES` over HTTP.
 */
export function createIdentityAuth(options: IdentityAuthOptions): IdentityAuth {
  return buildIdentityAuth(options);
}
