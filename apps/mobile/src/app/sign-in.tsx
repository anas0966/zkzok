/**
 * Signing in on the phone (P6-02; the web's screen 01): email and password, then the second
 * step when the account has one. Signing up and a forgotten password open the web admin.
 * @module mobile
 */
import { useMutation } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { buildAdminUrl } from '../api/addresses.ts';
import { AuthFailure, signInWithPassword } from '../auth/session.ts';
import { useRefreshSession } from '../auth/use-phone-session.ts';
import { AuthFormScreen } from '../components/auth-form-screen.tsx';
import { PhoneButton } from '../components/phone-button.tsx';
import { TextField } from '../components/text-field.tsx';
import { TextLink } from '../components/text-link.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';

/**
 * Words a failed sign-in: an unconfirmed email is sent to the web, the rest by kind.
 *
 * @param error - What the sign-in threw.
 * @returns The message key.
 */
function readSignInErrorKey(error: unknown): keyof MobileCatalog {
  if (error instanceof AuthFailure && error.code === 'EMAIL_NOT_VERIFIED') {
    return 'mobile.auth.signIn.emailNotVerified';
  }
  return `mobile.auth.error.${error instanceof AuthFailure ? error.kind : 'unknown'}`;
}

/**
 * The sign-in form.
 *
 * @returns The screen.
 * @see signInWithPassword - the request.
 */
export default function SignInScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const router = useRouter();
  const refreshSession = useRefreshSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signIn = useMutation({
    mutationFn: () => signInWithPassword(email, password),
    onSuccess: async ({ twoFactorRequired }) => {
      if (twoFactorRequired) {
        router.push('/two-factor');
        return;
      }
      await refreshSession();
      router.replace('/');
    },
  });
  const submit = (): void => {
    if (!signIn.isPending) signIn.mutate();
  };
  return (
    <AuthFormScreen
      title={t('mobile.auth.signIn.title')}
      description={t('mobile.auth.signIn.description')}
      error={signIn.isError ? t(readSignInErrorKey(signIn.error)) : null}
    >
      <TextField
        label={t('mobile.auth.email')}
        value={email}
        onChangeText={setEmail}
        kind="email"
      />
      <TextField
        label={t('mobile.auth.password')}
        value={password}
        onChangeText={setPassword}
        kind="password"
        secret
        onSubmitEditing={submit}
      />
      <PhoneButton
        label={t('mobile.auth.signIn.submit')}
        onPress={submit}
        busy={signIn.isPending}
      />
      <TextLink
        external
        label={t('mobile.auth.signIn.forgot')}
        onPress={() => void Linking.openURL(buildAdminUrl('/forgot-password'))}
      />
      <TextLink
        external
        label={t('mobile.auth.signIn.newHere')}
        onPress={() => void Linking.openURL(buildAdminUrl('/sign-up'))}
      />
    </AuthFormScreen>
  );
}
