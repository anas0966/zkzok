/**
 * The order page's return and refund dialogs (P4-07c): a return of shipped units with its
 * reason, and a refund (Figma 58) from lines, the shipping or an amount typed, paid back by
 * bank transfer or in cash. The refund's amount is figured as the server figures it.
 * @module admin
 */
import { calculateRefundAmount, sumOrderLineUnits } from '@zkzok/core/orders/amounts';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { parseMinorUnits } from '@zkzok/core/stores/money';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  FormField,
  Input,
  Radio,
  RadioGroup,
} from '@zkzok/ui';
import { useState } from 'react';
import type { OrdersCatalog } from './messages.ts';
import { LineUnitsField } from './order-parts.tsx';
import type { StoreOrderRecord } from './orders-api.ts';
import { formatOrderMoney } from './orders-page.tsx';
import type { RefundInput, ReturnInput } from './returns-api.ts';

/** The longest return or refund reason (as the API). */
const MAX_REASON = 500;

/** How a refund goes back: to the card through its app (card orders only), or by hand. */
type RefundMethodChoice = RefundInput['method'];

/** What both dialogs take: the order, whether it opens, and how it saves. */
interface OrderDialogProps<Input> {
  readonly order: StoreOrderRecord;
  readonly open: boolean;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (input: Input) => void;
}

/**
 * The units chosen per line, sent as the API's lines (lines with none left out).
 *
 * @param units - Units per line.
 * @returns The lines.
 */
function listChosenLines(
  units: Readonly<Record<string, number>>,
): { orderLineId: string; quantity: number }[] {
  return Object.entries(units)
    .filter(([, quantity]) => quantity > 0)
    .map(([orderLineId, quantity]) => ({ orderLineId, quantity }));
}

/**
 * The dialog to record a return: each shipped line's units coming back, and why.
 *
 * @param props - The order, its state and the save.
 * @returns The dialog.
 */
export function ReturnDialog({
  order,
  open,
  pending,
  onClose,
  onSubmit,
}: OrderDialogProps<ReturnInput>): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const [units, setUnits] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const lines = listChosenLines(units);
  const returnable = order.lines.filter((line) => line.fulfilledQuantity > line.returnedQuantity);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('returnDialog.title', { number: String(order.number) })}
        description={t('returnDialog.body')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={pending || lines.length === 0 || reason.trim() === ''}
              onClick={() => {
                onSubmit({ lines, reason });
              }}
            >
              {t('returnDialog.submit')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <ul className="grid gap-3">
            {returnable.map((line) => (
              <li key={line.id} className="flex items-center justify-between gap-3">
                <span className="grid gap-1">
                  <span className="text-label-default">{line.productTitle}</span>
                  {line.variantTitle && (
                    <span className="text-body-small text-muted-foreground">
                      {line.variantTitle}
                    </span>
                  )}
                </span>
                <LineUnitsField
                  label={t('returnDialog.quantityLabel', { title: line.productTitle })}
                  value={units[line.id] ?? 0}
                  max={line.fulfilledQuantity - line.returnedQuantity}
                  onChange={(next) => {
                    setUnits((current) => ({ ...current, [line.id]: next }));
                  }}
                />
              </li>
            ))}
          </ul>
          <FormField label={t('returnDialog.reason')}>
            <Input
              value={reason}
              maxLength={MAX_REASON}
              placeholder={t('returnDialog.reasonPlaceholder')}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * What is left to refund on an order: the amount (less refunds done or awaiting), each line's
 * units, and whether the shipping was paid back already.
 *
 * @param order - The order.
 * @returns What is left.
 */
export function describeRefundable(order: StoreOrderRecord): {
  amount: number;
  units: ReadonlyMap<string, number>;
  shippingRefunded: boolean;
} {
  const open = order.refunds.filter((refund) => refund.status !== 'declined');
  return {
    amount: order.totals.total - open.reduce((sum, refund) => sum + refund.amount, 0),
    units: new Map(
      order.lines.map((line) => [line.id, line.quantity - sumOrderLineUnits(open, line.id)]),
    ),
    shippingRefunded: open.some((refund) => refund.shippingAmount > 0),
  };
}

/**
 * The refund dialog (58): units per line, the shipping, how it is paid back, the reason, and
 * the amount (figured, or typed lower).
 *
 * @param props - The order, the return it refunds if any, its state and the save.
 * @param props.returnId - The return it pays back, with its units filled in.
 * @returns The dialog.
 */
export function RefundDialog({
  order,
  returnId,
  open,
  pending,
  onClose,
  onSubmit,
}: OrderDialogProps<RefundInput> & { readonly returnId?: string }): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const refundable = describeRefundable(order);
  const linked = order.returns.find((candidate) => candidate.id === returnId);
  const [units, setUnits] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      (linked?.lines ?? []).map((item) => [
        item.orderLineId,
        Math.min(item.quantity, refundable.units.get(item.orderLineId) ?? 0),
      ]),
    ),
  );
  const [includeShipping, setIncludeShipping] = useState(false);
  // A card order's money goes back to its card through the payment app (P5-05, 58).
  const methods: readonly RefundMethodChoice[] =
    order.paymentMethod === 'card'
      ? ['original_payment', 'bank_transfer', 'cash']
      : ['bank_transfer', 'cash'];
  const [method, setMethod] = useState<RefundMethodChoice>(methods[0] ?? 'bank_transfer');
  const [reason, setReason] = useState(linked?.reason ?? '');
  const [typed, setTyped] = useState('');
  const formatMoney = (amount: number) => formatOrderMoney(locale, amount, order.currency);
  const lines = listChosenLines(units);
  const figured = calculateRefundAmount(
    order.totals,
    lines.map((item) => {
      const line = order.lines.find((candidate) => candidate.id === item.orderLineId);
      return {
        quantity: item.quantity,
        ofQuantity: line?.quantity ?? 1,
        lineTotal: line?.lineTotal ?? 0,
      };
    }),
    includeShipping ? order.totals.shipping : 0,
  );
  const typedAmount =
    typed.trim() === '' ? null : parseMinorUnits(typed, order.currency as StoreCurrency);
  const amount = typedAmount ?? figured.amount;
  const amountError =
    typed.trim() !== '' &&
    (typedAmount === null || typedAmount <= 0 || typedAmount > refundable.amount)
      ? t('refund.error.amount', { amount: formatMoney(refundable.amount) })
      : undefined;
  const items = figured.amount - figured.shipping;
  const ready =
    !pending && amount > 0 && amount <= refundable.amount && !amountError && reason.trim() !== '';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('refund.title', { number: String(order.number) })}
        description={t('refund.body', {
          amount: formatMoney(order.totals.total),
          method: t(`orders.method.${order.paymentMethod}`),
        })}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={!ready}
              onClick={() => {
                onSubmit({
                  lines,
                  includeShipping,
                  method,
                  reason,
                  ...(typedAmount === null ? {} : { amount: typedAmount }),
                  ...(returnId ? { returnId } : {}),
                });
              }}
            >
              {t('refund.submit', { amount: formatMoney(amount) })}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <ul className="grid gap-2">
            {order.lines.map((line) => (
              <li
                key={line.id}
                className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
              >
                <span className="grid gap-1">
                  <span className="text-label-default">{line.productTitle}</span>
                  <span className="text-body-small text-muted-foreground">
                    {[
                      line.variantTitle,
                      t('refund.eachPrice', { price: formatMoney(line.unitPrice) }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <LineUnitsField
                  label={t('refund.quantityLabel', { title: line.productTitle })}
                  value={units[line.id] ?? 0}
                  max={refundable.units.get(line.id) ?? 0}
                  onChange={(next) => {
                    setUnits((current) => ({ ...current, [line.id]: next }));
                  }}
                />
              </li>
            ))}
          </ul>
          {order.totals.shipping > 0 && !refundable.shippingRefunded && (
            <Checkbox
              checked={includeShipping}
              onCheckedChange={(checked) => {
                setIncludeShipping(checked === true);
              }}
              label={t('refund.shipping', { amount: formatMoney(order.totals.shipping) })}
            />
          )}
          <FormField label={t('refund.reason')}>
            <Input
              value={reason}
              maxLength={MAX_REASON}
              placeholder={t('refund.reasonPlaceholder')}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </FormField>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-label-default">{t('refund.methodLabel')}</legend>
            <RadioGroup
              value={method}
              onValueChange={(next) => {
                setMethod(methods.find((choice) => choice === next) ?? 'bank_transfer');
              }}
              className={`grid gap-2 ${methods.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
            >
              {methods.map((choice) => (
                <div key={choice} className="rounded-md border border-border p-3">
                  <Radio value={choice} label={t(`refund.method.${choice}`)} />
                  <p className="ms-6 text-body-small text-muted-foreground">
                    {t(`refund.method.${choice}Body`)}
                  </p>
                </div>
              ))}
            </RadioGroup>
          </fieldset>
          <div className="grid gap-2 rounded-md bg-muted p-3">
            <dl className="grid gap-2 text-body-default">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t('refund.itemsSubtotal')}</dt>
                <dd className="tabular-nums">{formatMoney(items)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t('refund.shippingRow')}</dt>
                <dd className="tabular-nums">{formatMoney(figured.shipping)}</dd>
              </div>
            </dl>
            <div className="border-t border-border pt-2">
              <FormField
                label={t('refund.amount')}
                helper={t('refund.amountHint', { amount: formatMoney(refundable.amount) })}
                error={amountError}
              >
                <Input
                  inputMode="decimal"
                  value={typed}
                  placeholder={formatMoney(figured.amount)}
                  onChange={(event) => {
                    setTyped(event.target.value);
                  }}
                  className="tabular-nums"
                />
              </FormField>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
