/**
 * The app's start (P6-02): signed out opens sign-in; signed in opens the chosen store, or the
 * switcher when none is chosen.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { Redirect } from 'expo-router';
import { useChosenStoreId, usePhoneUser } from '../auth/use-phone-session.ts';
import { PhoneButton } from '../components/phone-button.tsx';
import { LoadingScreen } from '../components/loading-screen.tsx';
import { ErrorNotice } from '../components/notice.tsx';
import { Screen } from '../components/screen.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';

/**
 * Sends the person where they belong.
 *
 * @returns A redirect, or the wait or the failure to reach the server.
 */
export default function StartScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const user = usePhoneUser();
  const chosen = useChosenStoreId();
  if (user.isError) {
    return (
      <Screen>
        <ErrorNotice
          title={t('mobile.auth.error.title')}
          message={t('mobile.auth.error.network')}
        />
        <PhoneButton label={t('mobile.stores.retry')} onPress={() => void user.refetch()} />
      </Screen>
    );
  }
  if (user.isPending || chosen.isPending) return <LoadingScreen />;
  if (!user.data) return <Redirect href="/sign-in" />;
  return <Redirect href={chosen.data ? '/store' : '/stores'} />;
}
