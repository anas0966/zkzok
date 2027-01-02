/**
 * The second sign-in step on the phone (P6-02; the web's screen 54): the authenticator code, or
 * a backup code. An expired first step returns to sign-in.
 * @module mobile
 */
import { useMutation } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { AuthFailure, verifySecondFactor } from '../auth/session.ts';
import { useRefreshSession } from '../auth/use-phone-session.ts';
import { AuthFormScreen } from '../components/auth-form-screen.tsx';
import { PhoneButton } from '../components/phone-button.tsx';
import { TextField } from '../components/text-field.tsx';
import { TextLink } from '../components/text-link.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';

/**
 * The second-step form.
 *
 * @returns The screen.
 * @see verifySecondFactor - the request.
 */
export default function TwoFactorScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const router = useRouter();
  const refreshSession = useRefreshSession();
  const [method, setMethod] = useState<'app' | 'backup'>('app');
  const [code, setCode] = useState('');
  const verify = useMutation({
    mutationFn: () => verifySecondFactor(code, method),
    onSuccess: async () => {
      await refreshSession();
      router.replace('/');
    },
  });
  const kind = verify.error instanceof AuthFailure ? verify.error.kind : 'unknown';
  const submit = (): void => {
    if (!verify.isPending) verify.mutate();
  };
  return (
    <AuthFormScreen
      title={t('mobile.auth.twoFactor.title')}
      description={t(
        method === 'app'
          ? 'mobile.auth.twoFactor.description'
          : 'mobile.auth.twoFactor.backupDescription',
      )}
      error={verify.isError ? t(`mobile.auth.error.${kind}`) : null}
    >
      <TextField
        label={t(
          method === 'app' ? 'mobile.auth.twoFactor.code' : 'mobile.auth.twoFactor.backupCode',
        )}
        value={code}
        onChangeText={setCode}
        kind={method === 'app' ? 'code' : 'text'}
        onSubmitEditing={submit}
      />
      {kind === 'challengeExpired' ? (
        <PhoneButton
          label={t('mobile.auth.signIn.submit')}
          onPress={() => {
            router.replace('/sign-in');
          }}
        />
      ) : (
        <PhoneButton
          label={t('mobile.auth.twoFactor.submit')}
          onPress={submit}
          busy={verify.isPending}
        />
      )}
      <TextLink
        label={t(
          method === 'app' ? 'mobile.auth.twoFactor.useBackup' : 'mobile.auth.twoFactor.useApp',
        )}
        onPress={() => {
          setMethod(method === 'app' ? 'backup' : 'app');
          setCode('');
          verify.reset();
        }}
      />
    </AuthFormScreen>
  );
}
