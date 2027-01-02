/**
 * The store's orders (screen 215, P6-04): a search, the tabs with their counts, the orders by
 * day with their badge, a page at a time.
 * @module mobile
 */
import { formatDate, formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { AppText } from '../../../components/app-text.tsx';
import { ListRow, PhoneBadge, PhoneCard } from '../../../components/card.tsx';
import { ChoiceChips } from '../../../components/choice-chips.tsx';
import { ErrorNotice } from '../../../components/notice.tsx';
import { PhoneButton } from '../../../components/phone-button.tsx';
import { Screen } from '../../../components/screen.tsx';
import { TextField } from '../../../components/text-field.tsx';
import type { MobileCatalog } from '../../../i18n/catalog.ts';
import {
  ORDER_LIST_TABS,
  groupOrdersByDay,
  readOrderBadge,
  type OrderDay,
  type OrderListEntry,
  type OrderListTab,
} from '../../../orders/order-figures.ts';
import { formatOrderAmount } from '../../../orders/order-labels.ts';
import { useOrderList } from '../../../orders/use-orders.ts';
import { useActiveStore } from '../../../stores/active-store.tsx';
import { useTheme } from '../../../theme/theme.tsx';

/**
 * Reads the tab the list opens on (the home links to one).
 *
 * @param value - The address's `tab`.
 * @returns A known tab, or all.
 */
function readOpeningTab(value: string | string[] | undefined): OrderListTab {
  return ORDER_LIST_TABS.find((tab) => tab === value) ?? 'all';
}

/**
 * One order in the list.
 *
 * @param props - The order and what pressing it does.
 * @returns The row.
 */
function OrderRow({
  order,
  divided,
  onOpen,
}: {
  readonly order: OrderListEntry;
  readonly divided: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const badge = readOrderBadge(order);
  return (
    <ListRow
      divided={divided}
      onPress={onOpen}
      title={t('mobile.orders.row', { number: order.number, name: order.customerName })}
      detail={[
        formatDate(locale, new Date(order.createdAt), { hour: 'numeric', minute: '2-digit' }),
        t(`mobile.orders.method.${order.paymentMethod}`),
        t('mobile.orders.items', { count: order.itemCount }),
      ].join(' · ')}
      trailing={
        <View style={{ alignItems: 'flex-end', gap: theme.space['1'] }}>
          <AppText variant="body-medium">
            {formatOrderAmount(locale, order.total, order.currency)}
          </AppText>
          <PhoneBadge tone={badge.tone} label={t(`mobile.orders.badge.${badge.kind}`)} />
        </View>
      }
    />
  );
}

/**
 * Names a day of the list.
 *
 * @param day - The day.
 * @param locale - The language.
 * @param t - The messages.
 * @returns "Today", "Yesterday" or the date.
 */
function readDayHeading(
  day: OrderDay,
  locale: 'en' | 'ar',
  t: (key: 'mobile.orders.today' | 'mobile.orders.yesterday') => string,
): string {
  if (day.kind === 'date') {
    return formatDate(locale, day.date, { weekday: 'long', day: 'numeric', month: 'long' });
  }
  return t(day.kind === 'today' ? 'mobile.orders.today' : 'mobile.orders.yesterday');
}

/**
 * The orders tab.
 *
 * @returns The screen.
 * @see useOrderList - the pages.
 */
export default function OrdersScreen(): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  const store = useActiveStore();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<OrderListTab>(() => readOpeningTab(params.tab));
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const list = useOrderList(store, tab, search);
  const pages = list.data?.pages ?? [];
  const counts = pages[0]?.counts;
  const orders = pages.flatMap((page) => page.items);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    await list.refetch();
    setRefreshing(false);
  };
  return (
    <Screen refresh={{ refreshing, onRefresh: () => void refresh() }}>
      <AppText variant="heading-h3">{t('mobile.orders.title')}</AppText>
      <TextField
        label={t('mobile.orders.search')}
        value={typed}
        onChangeText={(value) => {
          setTyped(value);
          // Cleared: back to every order at once.
          if (value.trim() === '') setSearch('');
        }}
        onSubmitEditing={() => {
          setSearch(typed);
        }}
      />
      <ChoiceChips
        options={ORDER_LIST_TABS.map((value) => ({
          value,
          label: t(`mobile.orders.tab.${value}`),
          ...(counts && value !== 'all' ? { count: counts[value] } : {}),
        }))}
        value={tab}
        onChange={setTab}
      />
      {list.isError ? (
        <>
          <ErrorNotice title={t('mobile.auth.error.title')} message={t('mobile.orders.failed')} />
          <PhoneButton label={t('common.retry')} onPress={() => void list.refetch()} />
        </>
      ) : null}
      {list.isSuccess && orders.length === 0 ? (
        <AppText tone="muted-foreground">
          {search ? t('mobile.orders.noMatch') : t('mobile.orders.empty')}
        </AppText>
      ) : null}
      {groupOrdersByDay(orders, new Date()).map((group) => (
        <View key={group.day.key} style={{ gap: theme.space['2'] }}>
          <AppText variant="overline" tone="muted-foreground">
            {readDayHeading(group.day, locale, t)}
          </AppText>
          <PhoneCard padded={false}>
            {group.orders.map((order, index) => (
              <OrderRow
                key={order.id}
                order={order}
                divided={index > 0}
                onOpen={() => {
                  router.push(`/orders/${order.id}`);
                }}
              />
            ))}
          </PhoneCard>
        </View>
      ))}
      {list.hasNextPage ? (
        <PhoneButton
          variant="secondary"
          label={t('mobile.orders.more', {
            shown: formatNumber(locale, orders.length),
          })}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
        />
      ) : null}
    </Screen>
  );
}
