/**
 * The store's home (screen 213, P6-03): the greeting, the period, the sales figures and their
 * chart, what needs the merchant, and the latest orders. Each part shows only when the
 * person's role lets them see it.
 * @module mobile
 */
import { useQueryClient } from '@tanstack/react-query';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatDate, formatList, formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { useRouter } from 'expo-router';
import {
  ChevronsUpDown,
  CircleCheck,
  ShoppingBag,
  TriangleAlert,
  Truck,
  Undo2,
  Wallet,
  type LucideIcon,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { usePhoneUser } from '../../auth/use-phone-session.ts';
import { AppText } from '../../components/app-text.tsx';
import { BarChart } from '../../components/bar-chart.tsx';
import { IconTile, ListRow, PhoneBadge, PhoneCard } from '../../components/card.tsx';
import { ErrorNotice } from '../../components/notice.tsx';
import { PhoneButton } from '../../components/phone-button.tsx';
import { Screen } from '../../components/screen.tsx';
import { SegmentedControl } from '../../components/segmented-control.tsx';
import {
  HOME_PERIODS,
  calculateAverageOrder,
  calculateChange,
  listAttentionItems,
  readGreetingTime,
  readNameInitials,
  splitSalesFigures,
  type AttentionItem,
  type HomePeriod,
  type RecentOrder,
  type SalesFigure,
} from '../../home/home-figures.ts';
import { useStoreLowStock, useStoreOrderWork, useStoreSales } from '../../home/use-store-home.ts';
import type { MobileCatalog } from '../../i18n/catalog.ts';
import { useActiveStore } from '../../stores/active-store.tsx';
import { canReachStoreArea } from '../../stores/my-stores.ts';
import { useTheme } from '../../theme/theme.tsx';

/** Bars in each period's chart, as the server draws them. */
const PERIOD_BARS: Readonly<Record<HomePeriod, number>> = { today: 24, week: 7, month: 30 };

/** The icon of each thing that waits. */
const ATTENTION_ICONS: Readonly<Record<AttentionItem['kind'], LucideIcon>> = {
  toConfirm: CircleCheck,
  unfulfilled: Truck,
  unpaid: Wallet,
  returns: Undo2,
  lowStock: TriangleAlert,
};

/**
 * Formats an amount in minor units in the screen's language.
 *
 * @param locale - The language.
 * @param minor - The amount.
 * @param currency - Its currency.
 * @returns The amount, e.g. "JOD 34.750".
 * @see formatMinorAmount - the shared formatter.
 */
function formatHomeAmount(locale: 'en' | 'ar', minor: number, currency: string): string {
  return formatMinorAmount(locale, minor, currency as StoreCurrency);
}

/**
 * One figure with its change from the period before.
 *
 * @param props - The label, the value, and the two values compared.
 * @returns The card.
 */
function FigureCard({
  label,
  value,
  current,
  previous,
}: {
  readonly label: string;
  readonly value: string;
  readonly current: number;
  readonly previous: number;
}): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const change = calculateChange(current, previous);
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%' }}>
      <PhoneCard>
        <AppText variant="body-small" tone="muted-foreground">
          {label}
        </AppText>
        <AppText variant="heading-h4">{value}</AppText>
        {change === null ? null : (
          <View
            accessible
            accessibilityLabel={t('mobile.home.changeLabel', {
              change: formatNumber(locale, change / 100, {
                style: 'percent',
                signDisplay: 'exceptZero',
                maximumFractionDigits: 1,
              }),
            })}
          >
            <PhoneBadge
              tone={change >= 0 ? 'success' : 'destructive'}
              label={formatNumber(locale, change / 100, {
                style: 'percent',
                signDisplay: 'exceptZero',
                maximumFractionDigits: 1,
              })}
            />
          </View>
        )}
      </PhoneCard>
    </View>
  );
}

/**
 * The sales cards, the other currencies, and the chart.
 *
 * @param props - The period and its figures.
 * @returns The sales part.
 */
function SalesSection({
  period,
  figures,
  currency,
}: {
  readonly period: HomePeriod;
  readonly figures: readonly SalesFigure[];
  readonly currency: string | null;
}): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const { main, others } = splitSalesFigures(figures, currency, PERIOD_BARS[period]);
  const formatMoney = (minor: number): string => formatHomeAmount(locale, minor, main.currency);
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['3'] }}>
        <FigureCard
          label={t('mobile.home.sales')}
          value={formatMoney(main.sales)}
          current={main.sales}
          previous={main.previousSales}
        />
        <FigureCard
          label={t('mobile.home.orders')}
          value={formatNumber(locale, main.orders)}
          current={main.orders}
          previous={main.previousOrders}
        />
        <FigureCard
          label={t('mobile.home.averageOrder')}
          value={formatMoney(calculateAverageOrder(main.sales, main.orders))}
          current={calculateAverageOrder(main.sales, main.orders)}
          previous={calculateAverageOrder(main.previousSales, main.previousOrders)}
        />
      </View>
      {others.length === 0 ? null : (
        <AppText variant="body-small" tone="muted-foreground">
          {t('mobile.home.otherCurrencies', {
            amounts: formatList(
              locale,
              others.map((figure) => formatHomeAmount(locale, figure.sales, figure.currency)),
            ),
          })}
        </AppText>
      )}
      <PhoneCard>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <AppText variant="body-semibold">{t('mobile.home.chart.title')}</AppText>
          <AppText variant="body-semibold">{formatMoney(main.sales)}</AppText>
        </View>
        <BarChart values={main.series} label={t('mobile.home.chart.label', { period })} />
      </PhoneCard>
    </>
  );
}

/**
 * What waits for the merchant, or a calm line when nothing does.
 *
 * @param props - The items.
 * @returns The section.
 */
function AttentionSection({
  items,
}: {
  readonly items: readonly AttentionItem[];
}): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  return (
    <View style={{ gap: theme.space['2'] }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="body-semibold">{t('mobile.home.attention.title')}</AppText>
        <AppText variant="body-small" tone="muted-foreground">
          {t('mobile.home.attention.count', { count: items.length })}
        </AppText>
      </View>
      {items.length === 0 ? (
        <AppText tone="muted-foreground">{t('mobile.home.attention.empty')}</AppText>
      ) : (
        <PhoneCard padded={false}>
          {items.map((item, index) => {
            const Icon = ATTENTION_ICONS[item.kind];
            return (
              <ListRow
                key={item.kind}
                divided={index > 0}
                lead={
                  <IconTile>
                    <Icon color={theme.colors.foreground} size={18} />
                  </IconTile>
                }
                title={t(`mobile.home.attention.${item.kind}`, { count: item.count })}
                detail={
                  item.kind === 'lowStock'
                    ? (item.location ?? t('mobile.home.attention.lowStockDetail'))
                    : t(`mobile.home.attention.${item.kind}Detail`)
                }
                trailing={<PhoneBadge label={String(item.count)} />}
                {...(item.kind === 'returns' || item.kind === 'lowStock'
                  ? {}
                  : {
                      onPress: () => {
                        router.push({ pathname: '/orders', params: { tab: item.kind } });
                      },
                    })}
              />
            );
          })}
        </PhoneCard>
      )}
    </View>
  );
}

/**
 * The latest orders.
 *
 * @param props - The orders.
 * @returns The section.
 */
function RecentOrdersSection({
  orders,
}: {
  readonly orders: readonly RecentOrder[];
}): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  return (
    <View style={{ gap: theme.space['2'] }}>
      <AppText variant="body-semibold">{t('mobile.home.recent.title')}</AppText>
      {orders.length === 0 ? (
        <AppText tone="muted-foreground">{t('mobile.home.recent.empty')}</AppText>
      ) : (
        <PhoneCard padded={false}>
          {orders.map((order, index) => (
            <ListRow
              key={order.id}
              divided={index > 0}
              onPress={() => {
                router.push(`/orders/${order.id}`);
              }}
              lead={
                <IconTile>
                  <ShoppingBag color={theme.colors.foreground} size={18} />
                </IconTile>
              }
              title={t('mobile.home.recent.order', {
                number: order.number,
                name: order.customerName,
              })}
              detail={`${formatDate(locale, new Date(order.createdAt), {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })} · ${t(`mobile.home.payment.${order.paymentStatus}`)}`}
              trailing={
                <AppText variant="body-medium">
                  {formatHomeAmount(locale, order.total, order.currency)}
                </AppText>
              }
            />
          ))}
        </PhoneCard>
      )}
    </View>
  );
}

/**
 * The store's home.
 *
 * @returns The screen.
 * @see useStoreSales - the figures.
 * @see listAttentionItems - what waits.
 */
export default function HomeScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const store = useActiveStore();
  const user = usePhoneUser();
  const [period, setPeriod] = useState<HomePeriod>('today');
  const sales = useStoreSales(store, period);
  const work = useStoreOrderWork(store);
  const stock = useStoreLowStock(store);
  const [refreshing, setRefreshing] = useState(false);
  const seesOrders = canReachStoreArea(store, 'orders');
  const seesProducts = canReachStoreArea(store, 'products');
  // The list waits for every part the person may see, so it does not grow while read.
  const attentionReady =
    (seesOrders || seesProducts) &&
    (!seesOrders || work.isSuccess) &&
    (!seesProducts || stock.isSuccess);
  const failed = sales.isError || work.isError || stock.isError;
  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    await queryClient.refetchQueries({ queryKey: ['home', store.id] });
    setRefreshing(false);
  };
  return (
    <Screen refresh={{ refreshing, onRefresh: () => void refresh() }}>
      <Pressable
        accessibilityRole="button"
        // Named by the store's name it shows; the hint says what pressing does.
        accessibilityHint={t('mobile.home.switchStore')}
        onPress={() => {
          router.push('/stores');
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space['2'] }}
      >
        {/* The initials repeat the name beside them: decoration, hidden from screen readers. */}
        <View
          aria-hidden
          style={{
            width: 32,
            height: 32,
            borderRadius: theme.radius.md,
            backgroundColor: theme.colors.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AppText variant="label-small" tone="primary-foreground">
            {readNameInitials(store.name)}
          </AppText>
        </View>
        <AppText variant="body-semibold">{store.name}</AppText>
        <ChevronsUpDown color={theme.colors['muted-foreground']} size={16} />
      </Pressable>
      <AppText variant="heading-h3">
        {t(`mobile.home.greeting.${readGreetingTime(new Date())}`, {
          name: user.data?.name.split(' ')[0] ?? '',
        })}
      </AppText>
      {failed ? (
        <>
          <ErrorNotice title={t('mobile.auth.error.title')} message={t('mobile.home.failed')} />
          <PhoneButton label={t('mobile.stores.retry')} onPress={() => void refresh()} />
        </>
      ) : null}
      {seesOrders ? (
        <>
          <SegmentedControl
            options={HOME_PERIODS.map((value) => ({
              value,
              label: t(`mobile.home.period.${value}`),
            }))}
            value={period}
            onChange={setPeriod}
          />
          {sales.data ? (
            <SalesSection period={period} figures={sales.data} currency={store.defaultCurrency} />
          ) : null}
        </>
      ) : (
        <AppText tone="muted-foreground">{t('mobile.home.noOrders')}</AppText>
      )}
      {attentionReady ? (
        <AttentionSection items={listAttentionItems(work.data, stock.data)} />
      ) : null}
      {work.data ? <RecentOrdersSection orders={work.data.storeOrders.items} /> : null}
    </Screen>
  );
}
