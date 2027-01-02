/**
 * The chosen store's tabs (P6-03): Home and More for now; Orders, Products and Customers join
 * with their screens (P6-04, P6-05). A store that is no longer the person's sends them back
 * to the switcher.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { Redirect, Tabs } from 'expo-router';
import { Ellipsis, House } from 'lucide-react-native';
import { useEffect } from 'react';
import { LoadingScreen } from '../../components/loading-screen.tsx';
import { ErrorNotice } from '../../components/notice.tsx';
import { PhoneButton } from '../../components/phone-button.tsx';
import { Screen } from '../../components/screen.tsx';
import type { MobileCatalog } from '../../i18n/catalog.ts';
import { ActiveStoreProvider } from '../../stores/active-store.tsx';
import { clearChosenStore } from '../../stores/chosen-store.ts';
import { useCurrentStore } from '../../stores/use-my-stores.ts';
import { useTheme } from '../../theme/theme.tsx';

/**
 * Shows the tabs of the chosen store.
 *
 * @returns The tabs, a wait, an error with a retry, or the switcher.
 * @see useCurrentStore - which store.
 */
export default function StoreTabsLayout(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const current = useCurrentStore();
  const gone = current.state === 'gone';
  useEffect(() => {
    if (gone) void clearChosenStore();
  }, [gone]);
  if (current.state === 'gone') return <Redirect href="/stores" />;
  if (current.state === 'loading') return <LoadingScreen />;
  if (current.state === 'failed') {
    return (
      <Screen>
        <ErrorNotice title={t('mobile.auth.error.title')} message={t('mobile.stores.failed')} />
        <PhoneButton label={t('mobile.stores.retry')} onPress={current.retry} />
      </Screen>
    );
  }
  return (
    <ActiveStoreProvider store={current.store}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: theme.colors.foreground,
          tabBarInactiveTintColor: theme.colors['muted-foreground'],
          tabBarStyle: {
            backgroundColor: theme.colors.background,
            borderTopColor: theme.colors.border,
          },
          tabBarLabelStyle: theme.text('label-small'),
        }}
      >
        <Tabs.Screen
          name="home"
          options={{
            title: t('mobile.tabs.home'),
            tabBarIcon: ({ color, size }) => <House color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="more"
          options={{
            title: t('mobile.tabs.more'),
            tabBarIcon: ({ color, size }) => <Ellipsis color={color} size={size} />,
          }}
        />
      </Tabs>
    </ActiveStoreProvider>
  );
}
