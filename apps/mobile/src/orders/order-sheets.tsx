/**
 * The sheets an order's actions open (P6-04): a confirmation, with a reason when one is needed
 * (cancelling), and the fulfilment: where from, a tracking number, and whether to tell the
 * customer.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { AppText } from '../components/app-text.tsx';
import { BottomSheet } from '../components/bottom-sheet.tsx';
import { ErrorNotice } from '../components/notice.tsx';
import { PhoneButton } from '../components/phone-button.tsx';
import { TextField } from '../components/text-field.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';
import { useTheme } from '../theme/theme.tsx';
import {
  listUnitsLeft,
  suggestFulfillmentLocation,
  type FulfillmentLocation,
  type PhoneOrder,
} from './order-figures.ts';

/** Props of `OrderConfirmSheet`. */
export interface OrderConfirmSheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  /** Asks for a reason first (cancelling); the reason goes to `onConfirm`. */
  readonly needsReason?: boolean;
  readonly busy: boolean;
  /** What went wrong, when the last try failed. */
  readonly error: string | null;
  readonly onConfirm: (reason: string) => void;
  readonly onClose: () => void;
}

/**
 * Asks before an action on an order.
 *
 * @param props - The question, the action, and its state.
 * @returns The sheet.
 */
export function OrderConfirmSheet({
  open,
  title,
  message,
  confirmLabel,
  needsReason = false,
  busy,
  error,
  onConfirm,
  onClose,
}: OrderConfirmSheetProps): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const [reason, setReason] = useState('');
  return (
    <BottomSheet open={open} title={title} closeLabel={t('common.close')} onClose={onClose}>
      <AppText tone="muted-foreground">{message}</AppText>
      {needsReason ? (
        <TextField label={t('mobile.order.cancelReason')} value={reason} onChangeText={setReason} />
      ) : null}
      {error === null ? null : <ErrorNotice title={t('mobile.auth.error.title')} message={error} />}
      <PhoneButton
        label={confirmLabel}
        busy={busy}
        disabled={needsReason && reason.trim() === ''}
        onPress={() => {
          onConfirm(reason.trim());
        }}
      />
      <PhoneButton variant="secondary" label={t('common.cancel')} onPress={onClose} />
    </BottomSheet>
  );
}

/** What the fulfilment sheet sends. */
export interface FulfillmentChoice {
  readonly locationId: string;
  readonly trackingNumber: string;
  readonly notifyCustomer: boolean;
}

/** Props of `FulfillSheet`. */
export interface FulfillSheetProps {
  readonly open: boolean;
  readonly order: PhoneOrder;
  /** The store's locations, once read. */
  readonly locations: readonly FulfillmentLocation[] | undefined;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onFulfill: (choice: FulfillmentChoice) => void;
  readonly onClose: () => void;
}

/**
 * Ships every unit left from one location, suggested by where they all are.
 *
 * @param props - The order, its locations, and the action's state.
 * @returns The sheet.
 * @see suggestFulfillmentLocation - the suggestion.
 */
export function FulfillSheet({
  open,
  order,
  locations,
  busy,
  error,
  onFulfill,
  onClose,
}: FulfillSheetProps): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const left = listUnitsLeft(order);
  const [picked, setPicked] = useState<string | null>(null);
  const [trackingNumber, setTrackingNumber] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(true);
  const locationId = picked ?? suggestFulfillmentLocation(locations ?? [], left);
  const units = left.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <BottomSheet
      open={open}
      title={t('mobile.order.fulfill.title', { count: units })}
      closeLabel={t('common.close')}
      onClose={onClose}
    >
      <AppText variant="body-semibold">{t('mobile.order.fulfill.from')}</AppText>
      {locations === undefined ? (
        <AppText tone="muted-foreground">{t('common.loading')}</AppText>
      ) : null}
      {locations?.length === 0 ? (
        <AppText tone="muted-foreground">{t('mobile.order.fulfill.noLocation')}</AppText>
      ) : null}
      <View accessibilityRole="radiogroup" style={{ gap: theme.space['2'] }}>
        {(locations ?? []).map((location) => {
          const selected = location.locationId === locationId;
          return (
            <Pressable
              key={location.locationId}
              accessibilityRole="radio"
              aria-checked={selected}
              onPress={() => {
                setPicked(location.locationId);
              }}
              style={{
                minHeight: 48,
                justifyContent: 'center',
                paddingHorizontal: theme.space['3'],
                borderRadius: theme.radius.lg,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? theme.colors.primary : theme.colors.border,
              }}
            >
              <AppText variant="body-medium">{location.name}</AppText>
            </Pressable>
          );
        })}
      </View>
      <TextField
        label={t('mobile.order.fulfill.tracking')}
        value={trackingNumber}
        onChangeText={setTrackingNumber}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space['3'] }}>
        <Switch
          accessibilityLabel={t('mobile.order.fulfill.notify')}
          value={notifyCustomer}
          onValueChange={setNotifyCustomer}
        />
        <AppText>{t('mobile.order.fulfill.notify')}</AppText>
      </View>
      {error === null ? null : <ErrorNotice title={t('mobile.auth.error.title')} message={error} />}
      <PhoneButton
        label={t('mobile.order.fulfill.submit')}
        busy={busy}
        disabled={locationId === null}
        onPress={() => {
          if (locationId !== null) {
            onFulfill({ locationId, trackingNumber: trackingNumber.trim(), notifyCustomer });
          }
        }}
      />
      <PhoneButton variant="secondary" label={t('common.cancel')} onPress={onClose} />
    </BottomSheet>
  );
}
