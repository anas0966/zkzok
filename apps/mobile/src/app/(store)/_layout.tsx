/**
 * The chosen store's tabs (P6-03): Home, Orders (P6-04) and More; Products and Customers join
 * with their screens (P6-05). A store that is no longer the person's sends them back
 * to the switcher.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { Redirect, Tabs } from 'expo-router';
import { Ellipsis, House, ShoppingCart } from 'lucide-react-native';
import { useEffect } from 'react';
import { LoadingScreen } from '../../components/loading-screen.tsx';
import { ErrorNotice } from '../../components/notice.tsx';
import { PhoneButton } from '../../components/phone-button.tsx';
import { Screen } from '../../components/screen.tsx';
import type { MobileCatalog } from '../../i18n/catalog.ts';
import { useStoreOrderWork } from '../../home/use-store-home.ts';
import { ActiveStoreProvider } from '../../stores/active-store.tsx';
import { canReachStoreArea, type SwitcherStore } from '../../stores/my-stores.ts';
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
      <StoreTabs store={current.store} />
    </ActiveStoreProvider>
  );
}

/**
 * The tabs of a store: Orders only for a role that sees them, with the orders waiting to ship
 * on its badge.
 *
 * @param props - The store.
 * @returns The tabs.
 * @see useStoreOrderWork - the count, shared with the home.
 */
function StoreTabs({ store }: { readonly store: SwitcherStore }): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const work = useStoreOrderWork(store);
  const waiting = work.data?.storeOrders.counts.unfulfilled ?? 0;
  return (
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
        name="orders"
        options={{
          title: t('mobile.tabs.orders'),
          // Hidden from a role without orders; the tab's screens refuse them too.
          href: canReachStoreArea(store, 'orders') ? '/orders' : null,
          ...(waiting > 0 ? { tabBarBadge: waiting } : {}),
          tabBarIcon: ({ color, size }) => <ShoppingCart color={color} size={size} />,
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
  );
}
