/**
 * Switching store (screen 214, P6-02): the person's stores with their address, country and
 * standing (trial days left, locked). Choosing one opens it, and the app opens it next time;
 * a new store is made on the web.
 * @module mobile
 */
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { buildAdminUrl } from '../api/addresses.ts';
import { SESSION_KEYS, usePhoneSignOut } from '../auth/use-phone-session.ts';
import { AppText } from '../components/app-text.tsx';
import { PhoneButton } from '../components/phone-button.tsx';
import { LoadingScreen } from '../components/loading-screen.tsx';
import { ErrorNotice } from '../components/notice.tsx';
import { Screen } from '../components/screen.tsx';
import { TextLink } from '../components/text-link.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';
import { saveChosenStoreId } from '../stores/chosen-store.ts';
import {
  describeStoreStanding,
  formatStoreAddress,
  type SwitcherStore,
} from '../stores/my-stores.ts';
import { useMyStores } from '../stores/use-my-stores.ts';
import { useTheme } from '../theme/theme.tsx';

/**
 * One store in the list: its name, address and country, and its standing.
 *
 * @param props - The store and what choosing it does.
 * @returns The row.
 */
function StoreRow({
  store,
  onChoose,
}: {
  readonly store: SwitcherStore;
  readonly onChoose: () => void;
}): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const standing = describeStoreStanding(store, new Date());
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onChoose}
      style={{
        minHeight: 56,
        gap: theme.space['0-5'],
        paddingVertical: theme.space['3'],
        borderBottomWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <AppText variant="body-semibold">{store.name}</AppText>
      <AppText variant="body-small" tone="muted-foreground">
        {`${formatStoreAddress(store)} · ${store.country}`}
      </AppText>
      {standing.kind === 'trial' ? (
        <AppText variant="body-small" tone="warning">
          {t('mobile.stores.trial', { days: standing.daysLeft })}
        </AppText>
      ) : null}
      {standing.kind === 'locked' ? (
        <AppText variant="body-small" tone="destructive">
          {t('mobile.stores.locked')}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/**
 * The store switcher.
 *
 * @returns The screen.
 * @see useMyStores - the stores.
 */
export default function StoresScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const stores = useMyStores();
  const signOut = usePhoneSignOut();
  if (stores.isPending) return <LoadingScreen />;
  const choose = async (storeId: string): Promise<void> => {
    await saveChosenStoreId(storeId);
    queryClient.setQueryData(SESSION_KEYS.chosenStore, storeId);
    router.replace('/store');
  };
  return (
    <Screen>
      <AppText variant="heading-h3">{t('mobile.stores.title')}</AppText>
      {stores.isError ? (
        <>
          <ErrorNotice title={t('mobile.auth.error.title')} message={t('mobile.stores.failed')} />
          <PhoneButton label={t('mobile.stores.retry')} onPress={() => void stores.refetch()} />
        </>
      ) : null}
      {stores.data?.length === 0 ? (
        <AppText tone="muted-foreground">{t('mobile.stores.empty')}</AppText>
      ) : null}
      <View>
        {(stores.data ?? []).map((store) => (
          <StoreRow key={store.id} store={store} onChoose={() => void choose(store.id)} />
        ))}
      </View>
      <View>
        <TextLink
          external
          label={t('mobile.stores.add')}
          onPress={() => void Linking.openURL(buildAdminUrl('/setup'))}
        />
        <AppText variant="body-small" tone="muted-foreground">
          {t('mobile.stores.addHint')}
        </AppText>
      </View>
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
