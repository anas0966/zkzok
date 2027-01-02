/**
 * An order on the phone (screen 216, P6-04): its badges, what was sold, the amounts, the
 * customer (masked under the role's limit), and the actions its status and the role allow.
 * @module mobile
 */
import { listOrderActions, type OrderAction } from '@zkzok/core/orders/actions';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, MessageCircle, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { buildAdminUrl } from '../../../api/addresses.ts';
import { requestPhoneGraphql } from '../../../api/graphql-client.ts';
import { AppText } from '../../../components/app-text.tsx';
import { ListRow, PhoneBadge, PhoneCard } from '../../../components/card.tsx';
import { LoadingScreen } from '../../../components/loading-screen.tsx';
import { ErrorNotice } from '../../../components/notice.tsx';
import { PhoneButton } from '../../../components/phone-button.tsx';
import { Screen } from '../../../components/screen.tsx';
import { TextLink } from '../../../components/text-link.tsx';
import type { MobileCatalog } from '../../../i18n/catalog.ts';
import {
  CANCEL_ORDER,
  CONFIRM_ORDER,
  FULFILL_ORDER,
  MARK_ORDER_PAID,
  isMaskedContact,
  listUnitsLeft,
  readOrderBadge,
  readOrderFailure,
  type PhoneOrder,
} from '../../../orders/order-figures.ts';
import { formatOrderAmount } from '../../../orders/order-labels.ts';
import {
  FulfillSheet,
  OrderConfirmSheet,
  type FulfillmentChoice,
} from '../../../orders/order-sheets.tsx';
import {
  useFulfillmentLocations,
  usePhoneOrderChange,
  usePhoneOrder,
} from '../../../orders/use-orders.ts';
import { useActiveStore } from '../../../stores/active-store.tsx';
import { canReachStoreArea } from '../../../stores/my-stores.ts';
import { useTheme } from '../../../theme/theme.tsx';

/**
 * A label and its amount on a line of the payment card.
 *
 * @param props - The label, the amount, and whether it is the total.
 * @returns The line.
 */
function AmountLine({
  label,
  amount,
  strong = false,
}: {
  readonly label: string;
  readonly amount: string;
  readonly strong?: boolean;
}): React.JSX.Element {
  const variant = strong ? 'body-semibold' : 'body-default';
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <AppText variant={variant}>{label}</AppText>
      <AppText variant={variant}>{amount}</AppText>
    </View>
  );
}

/**
 * What was sold.
 *
 * @param props - The order.
 * @returns The card.
 */
function OrderLinesCard({ order }: { readonly order: PhoneOrder }): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const formatMoney = (minor: number): string => formatOrderAmount(locale, minor, order.currency);
  return (
    <PhoneCard padded={false}>
      {order.lines.map((line, index) => (
        <ListRow
          key={line.id}
          divided={index > 0}
          title={line.productTitle}
          detail={[
            ...(line.variantTitle ? [line.variantTitle] : []),
            t('mobile.order.unitPrice', {
              price: formatMoney(line.unitPrice),
              quantity: line.quantity,
            }),
            ...(line.fulfilledQuantity > 0
              ? [t('mobile.order.shipped', { count: line.fulfilledQuantity })]
              : []),
          ].join(' · ')}
          trailing={<AppText variant="body-medium">{formatMoney(line.lineTotal)}</AppText>}
        />
      ))}
    </PhoneCard>
  );
}

/**
 * The amounts and how the order is paid.
 *
 * @param props - The order.
 * @returns The card.
 */
function OrderPaymentCard({ order }: { readonly order: PhoneOrder }): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const formatMoney = (minor: number): string => formatOrderAmount(locale, minor, order.currency);
  const { totals } = order;
  return (
    <PhoneCard>
      <AppText variant="body-semibold">{t('mobile.order.payment')}</AppText>
      <AmountLine label={t('mobile.order.subtotal')} amount={formatMoney(totals.subtotal)} />
      <AmountLine
        label={t('mobile.order.shipping', { rate: order.shippingRate.name })}
        amount={formatMoney(totals.shipping)}
      />
      {totals.codFee > 0 ? (
        <AmountLine label={t('mobile.order.codFee')} amount={formatMoney(totals.codFee)} />
      ) : null}
      {totals.tax > 0 ? (
        <AmountLine
          label={t(totals.taxIncluded ? 'mobile.order.taxIncluded' : 'mobile.order.tax')}
          amount={formatMoney(totals.tax)}
        />
      ) : null}
      <AmountLine label={t('mobile.order.total')} amount={formatMoney(totals.total)} strong />
      {order.refunded > 0 ? (
        <AmountLine label={t('mobile.order.refunded')} amount={`−${formatMoney(order.refunded)}`} />
      ) : null}
      <AppText variant="body-small" tone="muted-foreground">
        {t(`mobile.orders.method.${order.paymentMethod}`)}
      </AppText>
    </PhoneCard>
  );
}

/**
 * The customer: name, phone with a call and WhatsApp (not for a masked number), and address.
 *
 * @param props - The order.
 * @returns The card.
 */
function OrderCustomerCard({ order }: { readonly order: PhoneOrder }): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const address = order.shippingAddress;
  const masked = isMaskedContact(order.phone);
  const digits = order.phone.replace(/\D/gu, '');
  return (
    <PhoneCard padded={false}>
      <ListRow
        title={`${address.firstName} ${address.lastName}`}
        {...(order.email ? { detail: order.email } : {})}
      />
      <ListRow
        divided
        title={order.phone}
        {...(masked ? { detail: t('mobile.order.contactHidden') } : {})}
        trailing={
          masked ? undefined : (
            <View style={{ flexDirection: 'row', gap: theme.space['2'] }}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={t('mobile.order.call')}
                onPress={() => void Linking.openURL(`tel:${order.phone}`)}
                style={{ padding: theme.space['2'] }}
              >
                <Phone color={theme.colors.foreground} size={20} />
              </Pressable>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={t('mobile.order.whatsapp')}
                onPress={() => void Linking.openURL(`https://wa.me/${digits}`)}
                style={{ padding: theme.space['2'] }}
              >
                <MessageCircle color={theme.colors.success} size={20} />
              </Pressable>
            </View>
          )
        }
      />
      <ListRow
        divided
        title={[address.address1, address.address2].filter(Boolean).join(', ')}
        detail={[address.city, address.region, address.country].filter(Boolean).join(', ')}
      />
    </PhoneCard>
  );
}

/**
 * The order screen.
 *
 * @returns The screen.
 * @see listOrderActions - which actions it offers.
 */
export default function OrderScreen(): React.JSX.Element {
  const { t, locale } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  const store = useActiveStore();
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const order = usePhoneOrder(store, orderId);
  const change = usePhoneOrderChange(store);
  const [pending, setPending] = useState<OrderAction | null>(null);
  const locations = useFulfillmentLocations(store, orderId, pending === 'fulfill');
  const navigateBack = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace('/orders');
  };
  if (order.isError) {
    return (
      <Screen>
        <ErrorNotice title={t('mobile.auth.error.title')} message={t('mobile.order.failed')} />
        <PhoneButton label={t('common.retry')} onPress={() => void order.refetch()} />
        <PhoneButton variant="secondary" label={t('common.back')} onPress={navigateBack} />
      </Screen>
    );
  }
  if (!order.data) return <LoadingScreen />;
  const current = order.data;
  const badge = readOrderBadge(current);
  const actions = listOrderActions(current, canReachStoreArea(store, 'orders', 'edit'));
  const failure = change.isError
    ? t(`mobile.order.failure.${readOrderFailure(change.error)}`)
    : null;
  const variables = { storeId: store.id, orderId: current.id };
  const run = (request: () => Promise<unknown>): void => {
    change.mutate(request, {
      onSuccess: () => {
        setPending(null);
      },
    });
  };
  const submitFulfillment = (choice: FulfillmentChoice): void => {
    run(() =>
      requestPhoneGraphql(FULFILL_ORDER, locale, {
        ...variables,
        input: {
          locationId: choice.locationId,
          lines: [...listUnitsLeft(current)],
          notifyCustomer: choice.notifyCustomer,
          ...(choice.trackingNumber ? { trackingNumber: choice.trackingNumber } : {}),
        },
      }),
    );
  };
  const close = (): void => {
    setPending(null);
    change.reset();
  };
  return (
    <Screen refresh={{ refreshing: order.isRefetching, onRefresh: () => void order.refetch() }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space['2'] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={navigateBack}
          style={{ padding: theme.space['1'] }}
        >
          <ChevronLeft
            color={theme.colors.foreground}
            size={22}
            style={locale === 'ar' ? { transform: [{ scaleX: -1 }] } : undefined}
          />
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText variant="heading-h3">
            {t('mobile.order.title', { number: current.number })}
          </AppText>
          <AppText variant="body-small" tone="muted-foreground">
            {formatDate(locale, new Date(current.createdAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </AppText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] }}>
        <PhoneBadge
          tone={current.paymentStatus === 'paid' ? 'success' : 'neutral'}
          label={t(`mobile.home.payment.${current.paymentStatus}`)}
        />
        <PhoneBadge tone={badge.tone} label={t(`mobile.orders.badge.${badge.kind}`)} />
      </View>
      <OrderLinesCard order={current} />
      <OrderPaymentCard order={current} />
      <OrderCustomerCard order={current} />
      {current.note ? (
        <PhoneCard>
          <AppText variant="body-semibold">{t('mobile.order.note')}</AppText>
          <AppText>{current.note}</AppText>
        </PhoneCard>
      ) : null}
      {actions.map((action, index) => (
        <PhoneButton
          key={action}
          variant={index === 0 && action !== 'cancel' ? 'primary' : 'secondary'}
          label={t(`mobile.order.action.${action}`)}
          onPress={() => {
            change.reset();
            setPending(action);
          }}
        />
      ))}
      <TextLink
        external
        label={t('mobile.order.openAdmin')}
        onPress={() => void Linking.openURL(buildAdminUrl(`/s/${store.id}/orders/${current.id}`))}
      />
      <OrderConfirmSheet
        open={pending === 'confirm' || pending === 'markPaid'}
        title={t(`mobile.order.action.${pending === 'markPaid' ? 'markPaid' : 'confirm'}`)}
        message={t(
          pending === 'markPaid' ? 'mobile.order.markPaidMessage' : 'mobile.order.confirmMessage',
        )}
        confirmLabel={t(`mobile.order.action.${pending === 'markPaid' ? 'markPaid' : 'confirm'}`)}
        busy={change.isPending}
        error={failure}
        onConfirm={() => {
          run(() =>
            pending === 'markPaid'
              ? requestPhoneGraphql(MARK_ORDER_PAID, locale, variables)
              : requestPhoneGraphql(CONFIRM_ORDER, locale, variables),
          );
        }}
        onClose={close}
      />
      <OrderConfirmSheet
        open={pending === 'cancel'}
        title={t('mobile.order.action.cancel')}
        message={t('mobile.order.cancelMessage')}
        confirmLabel={t('mobile.order.action.cancel')}
        needsReason
        busy={change.isPending}
        error={failure}
        onConfirm={(reason) => {
          run(() => requestPhoneGraphql(CANCEL_ORDER, locale, { ...variables, reason }));
        }}
        onClose={close}
      />
      <FulfillSheet
        open={pending === 'fulfill'}
        order={current}
        locations={locations.data}
        busy={change.isPending}
        error={failure}
        onFulfill={submitFulfillment}
        onClose={close}
      />
    </Screen>
  );
}
