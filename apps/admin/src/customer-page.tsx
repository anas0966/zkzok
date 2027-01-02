/**
 * A customer (Figma 21; P4-08b): their name and since when, what they spent, their orders and
 * the average, their orders (to each order), the team's notes, how to reach them, their
 * addresses, and whether they take marketing; with "customers: edit", changing their details
 * and addresses and writing notes. The AI insights, store credit, loyalty, merging and
 * messaging of the design come later (the owner's decision). One column on a phone.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { formatDate } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  Icon,
  IconButton,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { fetchProductStore } from './catalog-reads.ts';
import { AddressDialog, CustomerDialog, useCustomerMutation } from './customer-dialogs.tsx';
import {
  buildCustomerQueryKey,
  requestStoreCustomer,
  submitCustomerAddress,
  submitCustomerAddressDeletion,
  submitCustomerDetails,
  submitCustomerNote,
  type CustomerAddressRecord,
  type CustomerRecord,
} from './customers-api.ts';
import { CustomerAvatar } from './customers-page.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadCustomersCatalog, loadOrdersCatalog, type CustomersCatalog } from './messages.ts';
import { OrderAddressBlock, TeamNoteForm, TimelineEntry } from './order-parts.tsx';
import { buildOrderListQueryKey, requestStoreOrders } from './orders-list-api.ts';
import { OrderBadges, formatOrderTime } from './orders-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { readStoreIdParam } from './store-route.ts';

/** The longest team note (as the API). */
const MAX_NOTE = 2000;

/** The orders the page shows. */
const RECENT_ORDERS = 10;

/** The dialog open on the page. */
type PendingDialog =
  | { readonly kind: 'details' }
  | { readonly kind: 'address'; readonly address: CustomerAddressRecord | null }
  | { readonly kind: 'deleteAddress'; readonly address: CustomerAddressRecord }
  | null;

/**
 * Reads the customer's id from the address.
 *
 * @param params - The route's parameters.
 * @returns The customer's id, or `''`.
 */
function readCustomerIdParam(params: unknown): string {
  const value = (params as { customerId?: unknown } | null)?.customerId;
  return typeof value === 'string' ? value : '';
}

/**
 * Screen 21 with the orders' and customers' messages.
 *
 * @returns The page.
 */
export function CustomerPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <I18nScope loadCatalog={loadCustomersCatalog}>
        <CustomerScreen />
      </I18nScope>
    </I18nScope>
  );
}

/**
 * The customer's recent orders (21's "Orders"), each to its page.
 *
 * @param props - The store and the customer.
 * @param props.storeId - The store.
 * @param props.customerId - The customer.
 * @returns The card.
 */
function CustomerOrdersCard({
  storeId,
  customerId,
}: {
  readonly storeId: string;
  readonly customerId: string;
}): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  const input = { customerId, pageSize: RECENT_ORDERS };
  const orders = useQuery({
    queryKey: buildOrderListQueryKey(storeId, input),
    queryFn: () => requestStoreOrders(storeId, input),
  });
  return (
    <Card>
      <CardHeader title={t('customer.orders')} />
      <CardContent>
        {orders.data?.items.length === 0 ? (
          <p className="text-body-default text-muted-foreground">{t('customer.ordersEmpty')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {(orders.data?.items ?? []).map((order) => (
              <li
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <div className="grid gap-0.5">
                  <Link
                    to="/s/$storeId/orders/$orderId"
                    params={{ storeId, orderId: order.id }}
                    className="text-label-default underline-offset-4 hover:underline"
                  >
                    {t('orders.number', { number: String(order.number) })}
                  </Link>
                  <span className="text-body-small text-muted-foreground">
                    {formatOrderTime(locale, order.createdAt)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-default tabular-nums">
                    {formatMinorAmount(locale, order.total, order.currency as StoreCurrency)}
                  </span>
                  <OrderBadges order={order} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The team's notes (21's "Timeline"), newest first, with a box to add one.
 *
 * @param props - The customer, whether notes may be written, and how.
 * @param props.customer - Their notes.
 * @param props.canEdit - Whether the member may write notes.
 * @param props.pending - Whether a note is being saved.
 * @param props.onNote - Saves a note; resolves whether it was saved.
 * @returns The card.
 */
function CustomerNotesCard({
  customer,
  canEdit,
  pending,
  onNote,
}: {
  readonly customer: CustomerRecord;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly onNote: (note: string) => Promise<boolean>;
}): React.JSX.Element {
  const { t } = useI18n<CustomersCatalog>();
  return (
    <Card>
      <CardHeader title={t('customer.timeline')} />
      <CardContent className="grid gap-4">
        {canEdit && (
          <TeamNoteForm
            label={t('customer.noteLabel')}
            placeholder={t('customer.notePlaceholder')}
            postLabel={t('customer.notePost')}
            maxLength={MAX_NOTE}
            pending={pending}
            onNote={onNote}
          />
        )}
        <ol className="grid gap-3">
          {customer.notes.map((entry) => (
            <TimelineEntry
              key={entry.id}
              text={entry.authorName ?? ''}
              note={entry.body}
              at={entry.createdAt}
              strong
            />
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/**
 * The customer page (21).
 *
 * @returns The page.
 */
function CustomerScreen(): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const customerId = readCustomerIdParam(params);
  const [pending, setPending] = useState<PendingDialog>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const customer = useQuery({
    queryKey: buildCustomerQueryKey(storeId, customerId),
    queryFn: () => requestStoreCustomer(storeId, customerId),
    retry: (count, error) =>
      !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3,
  });
  const save = useCustomerMutation(storeId, () => {
    setPending(null);
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'customers'),
    'edit',
  );
  if (!customer.data) {
    const missing =
      customer.error instanceof GraphqlRequestError && customer.error.code === 'NOT_FOUND';
    return (
      <section className="p-4 md:p-6">
        <EditorLoadState
          missing={missing}
          failed={Boolean(customer.error) && !missing}
          errorTitle={t('customer.error')}
          cards={3}
        />
      </section>
    );
  }
  const current = customer.data;
  const currency: StoreCurrency = store.data?.defaultCurrency ?? 'JOD';
  const formatMoney = (amount: number) => formatMinorAmount(locale, amount, currency);
  const stats: [string, string][] = [
    [t('customer.stat.spent'), formatMoney(current.totalSpent)],
    [t('customer.stat.orders'), String(current.ordersCount)],
    [
      t('customer.stat.average'),
      formatMoney(
        current.ordersCount > 0 ? Math.round(current.totalSpent / current.ordersCount) : 0,
      ),
    ],
  ];
  const openDialog = (dialog: PendingDialog) => {
    save.clearRefusal();
    setPending(dialog);
  };
  return (
    <section className="grid grid-cols-1 gap-4 p-4 md:p-6">
      <header className="grid gap-2">
        <Link
          to="/s/$storeId/customers"
          params={{ storeId }}
          className="inline-flex w-fit items-center gap-1 text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} className="icon--directional" />
          {t('customer.back')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CustomerAvatar customer={current} />
            <div className="grid gap-0.5">
              <h1 className="text-heading-h3">
                {current.firstName} {current.lastName}
              </h1>
              <p className="text-body-small text-muted-foreground">
                {t('customer.since', {
                  date: formatDate(locale, new Date(current.createdAt), {
                    month: 'long',
                    year: 'numeric',
                  }),
                })}
              </p>
            </div>
          </div>
          {canEdit && (
            <Button
              variant="outline"
              onClick={() => {
                openDialog({ kind: 'details' });
              }}
            >
              {t('customer.edit')}
            </Button>
          )}
        </div>
      </header>
      {!canEdit && store.data && <Alert variant="info" title={t('customer.readOnly')} />}
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map(([label, value]) => (
          <Card key={label}>
            <CardContent className="grid gap-1">
              <span className="text-body-small text-muted-foreground">{label}</span>
              <span className="text-heading-h4 tabular-nums">{value}</span>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="grid gap-4">
          <CustomerOrdersCard storeId={storeId} customerId={current.id} />
          <CustomerNotesCard
            customer={current}
            canEdit={canEdit}
            pending={save.mutation.isPending}
            onNote={async (note) => {
              try {
                await save.mutation.mutateAsync({
                  run: () => submitCustomerNote(storeId, current.id, note),
                  done: t('customer.toast.noted'),
                });
                return true;
              } catch {
                return false;
              }
            }}
          />
        </div>
        <div className="grid gap-4">
          <Card>
            <CardHeader title={t('customer.contact')} />
            <CardContent className="grid gap-2 text-body-default">
              {current.email && (
                <p className="flex items-center gap-2 break-all">
                  <Icon name="mail" size={16} />
                  {current.email}
                </p>
              )}
              {current.phone && (
                <p className="flex items-center gap-2">
                  <Icon name="phone" size={16} />
                  <span dir="ltr">{current.phone}</span>
                </p>
              )}
              {current.locale && (
                <p className="text-body-small text-muted-foreground">
                  {t('customer.language')} ·{' '}
                  {t(current.locale === 'en' ? 'customer.language.en' : 'customer.language.ar')}
                </p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('customer.addresses', { count: current.addresses.length })} />
            <CardContent className="grid gap-3">
              {current.addresses.length === 0 && (
                <p className="text-body-default text-muted-foreground">
                  {t('customer.addressesEmpty')}
                </p>
              )}
              {current.addresses.map((entry) => (
                <div key={entry.id} className="grid gap-1 rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-label-default">
                      {entry.label}
                      {entry.isDefault && (
                        <Badge variant="secondary">{t('customer.addressDefault')}</Badge>
                      )}
                    </span>
                    {canEdit && (
                      <span className="flex gap-1">
                        <IconButton
                          icon="pencil"
                          variant="ghost"
                          label={t('customer.addressEdit')}
                          onClick={() => {
                            openDialog({ kind: 'address', address: entry });
                          }}
                        />
                        <IconButton
                          icon="trash"
                          variant="ghost"
                          label={t('customer.addressDelete')}
                          onClick={() => {
                            openDialog({ kind: 'deleteAddress', address: entry });
                          }}
                        />
                      </span>
                    )}
                  </div>
                  <div className="text-body-small">
                    <OrderAddressBlock address={entry.address} />
                  </div>
                </div>
              ))}
              {canEdit && (
                <Button
                  variant="outline"
                  onClick={() => {
                    openDialog({ kind: 'address', address: null });
                  }}
                >
                  <Icon name="plus" size={16} />
                  {t('customer.addressAdd')}
                </Button>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('customer.marketing')} />
            <CardContent className="flex items-center justify-between gap-2 text-body-default">
              <span>{t('customer.marketingEmail')}</span>
              <Badge variant={current.marketingConsent ? 'success' : 'outline'}>
                {current.marketingConsent
                  ? t('customers.marketing.subscribed')
                  : t('customers.marketing.notSubscribed')}
              </Badge>
            </CardContent>
          </Card>
        </div>
      </div>
      {pending?.kind === 'details' && (
        <CustomerDialog
          customer={current}
          pending={save.mutation.isPending}
          refusedField={save.refusedField}
          onClose={() => {
            setPending(null);
          }}
          onSubmit={(input) => {
            save.mutation.mutate({
              run: () => submitCustomerDetails(storeId, current.id, input),
              done: t('customer.toast.saved'),
            });
          }}
        />
      )}
      {pending?.kind === 'address' && (
        <AddressDialog
          customer={current}
          address={pending.address}
          pending={save.mutation.isPending}
          refusedField={save.refusedField}
          onClose={() => {
            setPending(null);
          }}
          onSubmit={(input) => {
            save.mutation.mutate({
              run: () =>
                submitCustomerAddress(storeId, current.id, pending.address?.id ?? null, input),
              done: t('customer.toast.addressSaved'),
            });
          }}
        />
      )}
      <Dialog
        open={pending?.kind === 'deleteAddress'}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <DialogContent
          title={t('addressDialog.deleteTitle')}
          description={t('addressDialog.deleteBody')}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPending(null);
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={save.mutation.isPending}
                onClick={() => {
                  if (pending?.kind !== 'deleteAddress') return;
                  const addressId = pending.address.id;
                  save.mutation.mutate({
                    run: () => submitCustomerAddressDeletion(storeId, current.id, addressId),
                    done: t('customer.toast.addressDeleted'),
                  });
                }}
              >
                {t('addressDialog.delete')}
              </Button>
            </>
          }
        />
      </Dialog>
    </section>
  );
}
