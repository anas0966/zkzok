/**
 * The payments screen (Figma 40, P4-03b): the built-in payment methods. Cash on delivery and
 * bank transfer switch on and off at once; bank transfer's details (bank, holder, IBAN, CliQ
 * alias, cancel window) are edited in a dialog (owner's decision: a button and a dialog), and
 * the IBAN is written only, shown masked. Card payment apps (P5-05) show as cards to install
 * or manage. Those who may only view see it all without the actions. A card on top says where
 * the business verification stands (P5-03b).
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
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
  FormField,
  Icon,
  Input,
  Switch,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadSalesCatalog, type SalesCatalog } from './messages.ts';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './store-route.ts';
import {
  buildSalesSettingsQueryKey,
  requestPaymentSettings,
  submitPaymentSettings,
  type PaymentSettingsInput,
  type PaymentSettingsRecord,
} from './sales-settings-api.ts';
import { StoreSettingsLayout } from './store-settings-nav.tsx';
import { PaymentAppCards } from './payment-apps.tsx';
import { buildVerificationQueryKey, requestStoreVerification } from './verification-api.ts';

/** The bank details form, as typed. */
interface BankDetailsForm {
  readonly bankName: string;
  readonly accountHolder: string;
  /** Empty keeps the saved IBAN. */
  readonly iban: string;
  readonly cliqAlias: string;
  readonly cancelAfterDays: string;
}

/** A bank details field the server or the form refused. */
type BankDetailsField = 'bankName' | 'accountHolder' | 'iban' | 'cliqAlias' | 'cancelAfterDays';

/**
 * Turns the bank details form into the save's bank transfer part: an empty IBAN keeps the
 * saved one, an empty alias removes it.
 *
 * @param form - The form.
 * @param enabled - Whether bank transfer is to be on after the save.
 * @returns The input's `bankTransfer`.
 */
export function convertBankDetailsToInput(
  form: BankDetailsForm,
  enabled: boolean,
): NonNullable<PaymentSettingsInput['bankTransfer']> {
  return {
    enabled,
    bankName: form.bankName.trim() || null,
    accountHolder: form.accountHolder.trim() || null,
    ...(form.iban.trim() ? { iban: form.iban } : {}),
    cliqAlias: form.cliqAlias.trim() || null,
    cancelAfterDays: Number(form.cancelAfterDays),
  };
}

/**
 * Reads which bank field a refused save names (`bankTransfer.iban` → `iban`).
 *
 * @param error - The refusal.
 * @returns The field, or `null` for another refusal.
 */
function readBankFieldError(error: unknown): BankDetailsField | null {
  if (!(error instanceof GraphqlRequestError) || error.code !== 'VALIDATION') return null;
  const field = error.field?.replace(/^bankTransfer\./u, '');
  return field === 'bankName' ||
    field === 'accountHolder' ||
    field === 'iban' ||
    field === 'cliqAlias' ||
    field === 'cancelAfterDays'
    ? field
    : null;
}

/**
 * Screen 40 with its messages.
 *
 * @returns The page.
 */
export function PaymentsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadSalesCatalog}>
      <PaymentSettingsScreen />
    </I18nScope>
  );
}

/**
 * The payments page.
 *
 * @returns The page.
 */
function PaymentSettingsScreen(): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<{ readonly enable: boolean } | null>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildSalesSettingsQueryKey(storeId, 'payments');
  const settings = useQuery({ queryKey: key, queryFn: () => requestPaymentSettings(storeId) });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const save = useMutation({
    mutationFn: (input: PaymentSettingsInput) => submitPaymentSettings(storeId, input),
    onSuccess: (result) => {
      queryClient.setQueryData(key, result);
      showToast({ variant: 'success', title: t('sales.payments.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });

  if (!settings.data || !store.data) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(settings.error) || store.data === null}
          errorTitle={t('sales.error.load')}
        />
      </StoreSettingsLayout>
    );
  }
  const { codEnabled, bankTransfer } = settings.data;
  const hasBankDetails = Boolean(
    bankTransfer.bankName &&
    bankTransfer.accountHolder &&
    (bankTransfer.ibanMasked ?? bankTransfer.cliqAlias),
  );

  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('sales.payments.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('sales.payments.description', { store: store.data.name })}
        </p>
      </header>
      {!canEdit && <Alert variant="info" title={t('sales.readOnly')} />}
      <VerificationStatusCard storeId={storeId} />
      <Card>
        <CardHeader
          title={t('sales.payments.builtIn.title')}
          description={t('sales.payments.builtIn.description')}
        />
        <CardContent className="flex flex-col divide-y divide-border">
          <div className="flex items-center justify-between gap-4 pb-4">
            <div className="flex flex-col gap-1">
              <span className="text-body-semibold">{t('sales.payments.cod.title')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('sales.payments.cod.description')}
              </span>
            </div>
            <Switch
              aria-label={t('sales.payments.cod.title')}
              checked={codEnabled}
              disabled={!canEdit || save.isPending}
              onCheckedChange={(enabled) => {
                save.mutate({ codEnabled: enabled });
              }}
            />
          </div>
          <div className="flex items-center justify-between gap-4 pt-4">
            <div className="flex flex-col gap-1">
              <span className="text-body-semibold">{t('sales.payments.bank.title')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('sales.payments.bank.description')}
              </span>
              {hasBankDetails && (
                <span className="flex items-center gap-1 text-body-small" dir="auto">
                  <Icon name="building" size={14} />
                  {t('sales.payments.bank.account', {
                    bank: bankTransfer.bankName ?? '',
                    iban: bankTransfer.ibanMasked ?? bankTransfer.cliqAlias ?? '',
                  })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {canEdit && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setEditing({ enable: bankTransfer.enabled });
                  }}
                >
                  {t('sales.payments.bank.edit')}
                </Button>
              )}
              <Switch
                aria-label={t('sales.payments.bank.title')}
                checked={bankTransfer.enabled}
                disabled={!canEdit || save.isPending}
                onCheckedChange={(enabled) => {
                  // Turning it on asks for the details first when there are none.
                  if (enabled && !hasBankDetails) setEditing({ enable: true });
                  else save.mutate({ bankTransfer: { enabled } });
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>
      <PaymentAppCards storeId={storeId} currency={store.data.defaultCurrency ?? ''} />
      {hasAccess(
        store.data.permissions.find((row) => row.area === 'payouts'),
        'view',
      ) && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-4 pt-5">
            <Icon name="dollar" size={20} className="shrink-0" />
            <div className="grid min-w-0 flex-1 gap-1">
              <span className="text-body-semibold">{t('sales.payments.payouts.title')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('sales.payments.payouts.description')}
              </span>
            </div>
            <Button asChild variant="outline">
              <Link to="/s/$storeId/payouts" params={{ storeId }}>
                {t('sales.payments.payouts.open')}
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="flex items-start gap-3 pt-5">
          <Icon name="shield" size={20} className="mt-0.5 shrink-0" />
          <div className="flex flex-col gap-1">
            <span className="text-body-semibold">{t('sales.payments.pci.title')}</span>
            <span className="text-body-small text-muted-foreground">
              {t('sales.payments.pci.description')}
            </span>
          </div>
        </CardContent>
      </Card>
      {editing && (
        <BankDetailsDialog
          storeId={storeId}
          settings={settings.data}
          enable={editing.enable}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </StoreSettingsLayout>
  );
}

/** Each verification state's badge on the payments page. */
const VERIFICATION_BADGES = {
  draft: 'warning',
  submitted: 'info',
  inReview: 'info',
  actionNeeded: 'destructive',
  verified: 'success',
  rejected: 'destructive',
} as const;

/**
 * Where the business verification stands, with a link to it (40, P5-03b): payment apps wait
 * for it, and orders are limited until then.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The card, or nothing while it loads or when it cannot be read.
 */
function VerificationStatusCard({
  storeId,
}: {
  readonly storeId: string;
}): React.JSX.Element | null {
  const { t } = useI18n<SalesCatalog>();
  const verification = useQuery({
    queryKey: buildVerificationQueryKey(storeId, 'verification'),
    queryFn: () => requestStoreVerification(storeId),
  });
  if (!verification.data) return null;
  const { status } = verification.data;
  const body =
    status === 'submitted' || status === 'inReview'
      ? t('sales.verification.body.review')
      : t(`sales.verification.body.${status}`, { limit: 50 });
  return (
    <Card>
      <CardHeader title={t('sales.verification.title')}>
        <Badge className="self-start" variant={VERIFICATION_BADGES[status]}>
          {t(`sales.verification.status.${status}`)}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-body-small text-muted-foreground">{body}</span>
        <Button variant={status === 'draft' ? 'default' : 'outline'} asChild>
          <Link to="/s/$storeId/settings/verification" params={{ storeId }}>
            {t(status === 'draft' ? 'sales.verification.open' : 'sales.verification.view')}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * The bank transfer details dialog: bank, holder, IBAN (written only), CliQ alias and the
 * cancel window. Saving with `enable` turns bank transfer on too.
 *
 * @param props - The store, its settings, whether the save turns it on, and closing.
 * @param props.storeId - The store.
 * @param props.settings - The saved settings.
 * @param props.enable - Whether bank transfer is on after the save.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
export function BankDetailsDialog({
  storeId,
  settings,
  enable,
  onClose,
}: {
  readonly storeId: string;
  readonly settings: PaymentSettingsRecord;
  readonly enable: boolean;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const saved = settings.bankTransfer;
  const [form, setForm] = useState<BankDetailsForm>({
    bankName: saved.bankName ?? '',
    accountHolder: saved.accountHolder ?? '',
    iban: '',
    cliqAlias: saved.cliqAlias ?? '',
    cancelAfterDays: String(saved.cancelAfterDays),
  });
  const [refused, setRefused] = useState<BankDetailsField | null>(null);
  const save = useMutation({
    mutationFn: () =>
      submitPaymentSettings(storeId, { bankTransfer: convertBankDetailsToInput(form, enable) }),
    onSuccess: (result) => {
      queryClient.setQueryData(buildSalesSettingsQueryKey(storeId, 'payments'), result);
      showToast({ variant: 'success', title: t('sales.payments.saved') });
      onClose();
    },
    onError: (error) => {
      const field = readBankFieldError(error);
      setRefused(field);
      if (!field) showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });
  /**
   * Reads a field's error text, if the save refused it.
   *
   * @param field - The field.
   * @returns The message, or `undefined`.
   */
  const readError = (field: BankDetailsField) => {
    if (refused !== field) return undefined;
    if (field === 'iban' && !form.iban.trim()) return t('sales.payments.bank.error.ibanOrCliq');
    if (field === 'iban' || field === 'cliqAlias' || field === 'cancelAfterDays')
      return t(`sales.payments.bank.error.${field}`);
    return t('sales.payments.bank.error.required');
  };
  const update = (field: keyof BankDetailsForm, value: string) => {
    setForm({ ...form, [field]: value });
    if (refused === field) setRefused(null);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={t('sales.payments.bank.dialog.title')}
        description={t('sales.payments.bank.dialog.description')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('sales.payments.bank.cancel')}
            </Button>
            <Button type="submit" form="bank-details" disabled={save.isPending}>
              {t('sales.payments.bank.save')}
            </Button>
          </>
        }
      >
        <form
          id="bank-details"
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <FormField label={t('sales.payments.bank.bankName')} error={readError('bankName')}>
            <Input
              value={form.bankName}
              maxLength={100}
              onChange={(event) => {
                update('bankName', event.target.value);
              }}
            />
          </FormField>
          <FormField
            label={t('sales.payments.bank.accountHolder')}
            error={readError('accountHolder')}
          >
            <Input
              value={form.accountHolder}
              maxLength={100}
              onChange={(event) => {
                update('accountHolder', event.target.value);
              }}
            />
          </FormField>
          <FormField
            label={t('sales.payments.bank.iban')}
            helper={
              saved.ibanMasked
                ? t('sales.payments.bank.ibanSaved', { iban: saved.ibanMasked })
                : undefined
            }
            error={readError('iban')}
          >
            <Input
              value={form.iban}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={42}
              onChange={(event) => {
                update('iban', event.target.value);
              }}
            />
          </FormField>
          <FormField label={t('sales.payments.bank.cliqAlias')} error={readError('cliqAlias')}>
            <Input
              value={form.cliqAlias}
              dir="ltr"
              autoComplete="off"
              maxLength={30}
              onChange={(event) => {
                update('cliqAlias', event.target.value);
              }}
            />
          </FormField>
          <FormField
            label={t('sales.payments.bank.cancelAfterDays')}
            error={readError('cancelAfterDays')}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={30}
              value={form.cancelAfterDays}
              onChange={(event) => {
                update('cancelAfterDays', event.target.value);
              }}
            />
          </FormField>
        </form>
      </DialogContent>
    </Dialog>
  );
}
