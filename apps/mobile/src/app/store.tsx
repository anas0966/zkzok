/**
 * The chosen store (P6-02): its name and the way to another store, until its home arrives
 * (P6-03). A store that is no longer the person's sends them back to the switcher.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { Redirect, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useChosenStoreId, usePhoneSignOut } from '../auth/use-phone-session.ts';
import { AppText } from '../components/app-text.tsx';
import { PhoneButton } from '../components/phone-button.tsx';
import { LoadingScreen } from '../components/loading-screen.tsx';
import { Screen } from '../components/screen.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';
import { clearChosenStore } from '../stores/chosen-store.ts';
import { useMyStores } from '../stores/use-my-stores.ts';

/**
 * The store screen.
 *
 * @returns The screen, or the switcher when the store is not the person's.
 */
export default function StoreScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const router = useRouter();
  const chosen = useChosenStoreId();
  const stores = useMyStores();
  const signOut = usePhoneSignOut();
  const store = stores.data?.find((candidate) => candidate.id === chosen.data);
  const gone = stores.isSuccess && chosen.isSuccess && !store;
  useEffect(() => {
    if (gone) void clearChosenStore();
  }, [gone]);
  if (gone) return <Redirect href="/stores" />;
  if (!store) return <LoadingScreen />;
  return (
    <Screen>
      <AppText variant="heading-h3">{store.name}</AppText>
      <AppText tone="muted-foreground">{t('mobile.store.soon')}</AppText>
      <PhoneButton
        variant="secondary"
        label={t('mobile.store.switch')}
        onPress={() => {
          router.push('/stores');
        }}
      />
      <PhoneButton
        variant="secondary"
        label={t('mobile.session.signOut')}
        onPress={() => {
          signOut.mutate();
        }}
        busy={signOut.isPending}
      />
    </Screen>
  );
}
