/**
 * The checkout settings screen (Figma 41, P4-03b): customer accounts, what shoppers check out
 * with, the company and postal code fields, WhatsApp confirmation of cash-on-delivery orders,
 * and order notes; saved from the unsaved changes bar. Abandoned checkouts join with P4-10;
 * gift wrapping, tipping and automatic fulfilment come later (P4-03 §1). Those who may only
 * view see it all without saving.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  FormField,
  Input,
  Radio,
  RadioGroup,
  useToast,
} from '@zkzok/ui';
import { useEffect, useMemo, useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { FilterSelect } from './filter-select.tsx';
import { loadSalesCatalog, type SalesCatalog } from './messages.ts';
import {
  EditorLoadState,
  LeaveGuardDialog,
  UnsavedChangesBar,
  useLeaveGuard,
} from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';
import {
  buildSalesSettingsQueryKey,
  requestCheckoutSettings,
  submitCheckoutSettings,
  type CheckoutSettingsRecord,
} from './sales-settings-api.ts';
import { StoreSettingsLayout } from './store-settings-nav.tsx';

/** The account modes, in the design's order. */
const ACCOUNT_MODES = ['guest', 'optional', 'required'] as const;

/** The contact methods, in the design's order. */
const CONTACT_METHODS = ['phoneOrEmail', 'phone', 'email'] as const;

/** The field requirements, in the design's order. */
const FIELD_REQUIREMENTS = ['hidden', 'optional', 'required'] as const;

/**
 * Screen 41 with its messages.
 *
 * @returns The page.
 */
export function CheckoutSettingsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadSalesCatalog}>
      <CheckoutSettingsScreen />
    </I18nScope>
  );
}

/**
 * The checkout settings page.
 *
 * @returns The page.
 */
function CheckoutSettingsScreen(): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildSalesSettingsQueryKey(storeId, 'checkout');
  const record = useQuery({ queryKey: key, queryFn: () => requestCheckoutSettings(storeId) });
  const [form, setForm] = useState<CheckoutSettingsRecord | null>(null);
  useEffect(() => {
    if (record.data) setForm(record.data);
  }, [record.data]);
  const dirty = useMemo(
    () => Boolean(record.data && form) && JSON.stringify(record.data) !== JSON.stringify(form),
    [record.data, form],
  );
  const save = useMutation({
    mutationFn: (input: CheckoutSettingsRecord) => submitCheckoutSettings(storeId, input),
    onSuccess: (result) => {
      queryClient.setQueryData(key, result);
      showToast({ variant: 'success', title: t('sales.checkout.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });
  const blocker = useLeaveGuard(dirty, save.isPending);
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );

  if (!form || !record.data || !store.data) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(record.error) || store.data === null}
          errorTitle={t('sales.error.load')}
        />
      </StoreSettingsLayout>
    );
  }
  const saved = record.data;
  const readOnly = !canEdit;
  const fieldOptions = FIELD_REQUIREMENTS.map(
    (value) => [value, t(`sales.checkout.field.${value}`)] as const,
  );

  return (
    <StoreSettingsLayout storeId={storeId}>
      <form
        className="flex flex-col gap-5 pb-24"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(form);
        }}
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('sales.checkout.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('sales.checkout.description', { store: store.data.name })}
          </p>
        </header>
        {readOnly && <Alert variant="info" title={t('sales.readOnly')} />}

        <Card>
          <CardHeader title={t('sales.checkout.accounts.title')} />
          <CardContent>
            <RadioGroup
              value={form.customerAccounts}
              disabled={readOnly}
              aria-label={t('sales.checkout.accounts.title')}
              onValueChange={(value) => {
                setForm({
                  ...form,
                  customerAccounts: value as CheckoutSettingsRecord['customerAccounts'],
                });
              }}
            >
              {ACCOUNT_MODES.map((mode) => (
                <div
                  key={mode}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border p-4 has-[[data-state=checked]]:border-foreground"
                >
                  <Radio
                    value={mode}
                    label={
                      <span className="flex flex-col">
                        <span className="text-body-semibold">
                          {t(`sales.checkout.accounts.${mode}`)}
                        </span>
                        <span className="text-body-small text-muted-foreground">
                          {t(`sales.checkout.accounts.${mode}Hint`)}
                        </span>
                      </span>
                    }
                  />
                  {mode === 'optional' && (
                    <Badge variant="secondary">{t('sales.checkout.accounts.recommended')}</Badge>
                  )}
                </div>
              ))}
            </RadioGroup>
          </CardContent>
        </Card>

        <div className="grid gap-5 md:grid-cols-2">
          <Card>
            <CardHeader title={t('sales.checkout.contact.title')} />
            <CardContent className="flex flex-col gap-4">
              <FormField label={t('sales.checkout.contact.method')}>
                <FilterSelect
                  label={t('sales.checkout.contact.method')}
                  value={form.contactMethod}
                  options={CONTACT_METHODS.map((value) => [
                    value,
                    t(`sales.checkout.contact.${value}`),
                  ])}
                  onChange={(value) => {
                    if (!readOnly)
                      setForm({
                        ...form,
                        contactMethod: value as CheckoutSettingsRecord['contactMethod'],
                      });
                  }}
                />
              </FormField>
              <FormField label={t('sales.checkout.contact.company')}>
                <FilterSelect
                  label={t('sales.checkout.contact.company')}
                  value={form.companyField}
                  options={fieldOptions}
                  onChange={(value) => {
                    if (!readOnly)
                      setForm({
                        ...form,
                        companyField: value as CheckoutSettingsRecord['companyField'],
                      });
                  }}
                />
              </FormField>
              <FormField label={t('sales.checkout.contact.postalCode')}>
                <FilterSelect
                  label={t('sales.checkout.contact.postalCode')}
                  value={form.postalCodeField}
                  options={fieldOptions}
                  onChange={(value) => {
                    if (!readOnly)
                      setForm({
                        ...form,
                        postalCodeField: value as CheckoutSettingsRecord['postalCodeField'],
                      });
                  }}
                />
              </FormField>
            </CardContent>
          </Card>

          <Card>
            <CardHeader title={t('sales.checkout.processing.title')} />
            <CardContent className="flex flex-col gap-4">
              <Checkbox
                label={t('sales.checkout.processing.codConfirmation')}
                checked={form.codConfirmation}
                disabled={readOnly}
                onCheckedChange={(checked) => {
                  setForm({ ...form, codConfirmation: checked === true });
                }}
              />
              {form.codConfirmation && (
                <FormField
                  label={t('sales.checkout.processing.codConfirmationHours')}
                  helper={t('sales.checkout.processing.codConfirmationHint', {
                    hours: form.codConfirmationHours,
                  })}
                >
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={72}
                    disabled={readOnly}
                    value={String(form.codConfirmationHours)}
                    onChange={(event) => {
                      setForm({ ...form, codConfirmationHours: Number(event.target.value) });
                    }}
                  />
                </FormField>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader title={t('sales.checkout.extras.title')} />
          <CardContent>
            <Checkbox
              label={
                <span className="flex flex-col">
                  <span>{t('sales.checkout.extras.orderNotes')}</span>
                  <span className="text-body-small text-muted-foreground">
                    {t('sales.checkout.extras.orderNotesHint')}
                  </span>
                </span>
              }
              checked={form.orderNotes}
              disabled={readOnly}
              onCheckedChange={(checked) => {
                setForm({ ...form, orderNotes: checked === true });
              }}
            />
          </CardContent>
        </Card>

        {canEdit && dirty && (
          <UnsavedChangesBar
            saving={save.isPending}
            onDiscard={() => {
              setForm(saved);
            }}
          />
        )}
        <LeaveGuardDialog blocker={blocker} />
      </form>
    </StoreSettingsLayout>
  );
}
