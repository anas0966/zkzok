/**
 * The customers' dialogs (P4-08b): a customer's details (added by hand or changed), and one of
 * their addresses with its country and governorate. A refusal naming a field shows on it.
 * @module admin
 */
import { MARKET_COUNTRY_CODES } from '@zkzok/core/stores/catalog';
import { listCountryRegions, readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { useToast, Button, Checkbox, Dialog, DialogContent, FormField, Input } from '@zkzok/ui';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useState } from 'react';
import { buildCustomerListQueryKey, buildCustomerQueryKey } from './customers-api.ts';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import type {
  CustomerAddressRecord,
  CustomerAddressWrite,
  CustomerInput,
  CustomerRecord,
} from './customers-api.ts';
import type { CustomersCatalog } from './messages.ts';

/** What a dialog takes: whether it saves, the field the server refused, and the save. */
interface CustomerDialogBase<Input> {
  readonly pending: boolean;
  /** The field a refusal named, shown on it. */
  readonly refusedField: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: Input) => void;
}

/**
 * A select inside a labelled field.
 *
 * @param props - The label, value, options and change handler.
 * @param props.label - The field's label.
 * @param props.value - The value chosen.
 * @param props.options - Value and label pairs.
 * @param props.onChange - Takes the new value.
 * @returns The field.
 */
function ChoiceField({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly (readonly [string, string])[];
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <FormField label={label}>
      <FilterSelect
        label={label}
        value={value}
        onChange={onChange}
        options={options}
        className="w-full"
      />
    </FormField>
  );
}

/**
 * The dialog to add a customer or change their details.
 *
 * @param props - The customer to change (none to add one), and the save.
 * @param props.customer - The customer, or `null` to add one.
 * @returns The dialog.
 */
export function CustomerDialog({
  customer,
  pending,
  refusedField,
  onClose,
  onSubmit,
}: CustomerDialogBase<CustomerInput> & {
  readonly customer: CustomerRecord | null;
}): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  // A role that hides customers' contact sees it masked and cannot change it (P4-11).
  const contactLocked = customer?.contactHidden === true;
  const [form, setForm] = useState({
    firstName: customer?.firstName ?? '',
    lastName: customer?.lastName ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    locale: customer?.locale ?? locale,
    marketingConsent: customer?.marketingConsent ?? false,
  });
  const handleChange =
    (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, [field]: event.target.value }));
    };
  const errors: Partial<Record<string, string>> = {
    firstName: refusedField === 'firstName' ? t('customerDialog.error.required') : undefined,
    phone: refusedField === 'phone' ? t('customerDialog.error.phone') : undefined,
    email: refusedField === 'email' ? t('customerDialog.error.email') : undefined,
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={customer ? t('customerDialog.editTitle') : t('customerDialog.addTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={
                pending ||
                form.firstName.trim() === '' ||
                (!contactLocked && form.phone.trim() === '' && form.email.trim() === '')
              }
              onClick={() => {
                onSubmit({
                  firstName: form.firstName,
                  lastName: form.lastName,
                  ...(contactLocked ? {} : { phone: form.phone, email: form.email }),
                  locale: form.locale,
                  marketingConsent: form.marketingConsent,
                });
              }}
            >
              {t('customerDialog.save')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('customerDialog.firstName')} error={errors['firstName']}>
            <Input value={form.firstName} maxLength={200} onChange={handleChange('firstName')} />
          </FormField>
          <FormField label={t('customerDialog.lastName')}>
            <Input value={form.lastName} maxLength={200} onChange={handleChange('lastName')} />
          </FormField>
          <FormField
            label={t('customerDialog.phone')}
            helper={
              contactLocked ? t('customerDialog.contactHidden') : t('customerDialog.phoneHint')
            }
            error={errors['phone']}
          >
            <Input
              dir="ltr"
              type="tel"
              inputMode="tel"
              value={form.phone}
              disabled={contactLocked}
              onChange={handleChange('phone')}
            />
          </FormField>
          <FormField
            label={t('customerDialog.email')}
            error={errors['email']}
            {...(contactLocked ? { helper: t('customerDialog.contactHidden') } : {})}
          >
            <Input
              dir="ltr"
              type="email"
              value={form.email}
              disabled={contactLocked}
              onChange={handleChange('email')}
            />
          </FormField>
          <ChoiceField
            label={t('customerDialog.language')}
            value={form.locale}
            options={[
              ['ar', t('customer.language.ar')],
              ['en', t('customer.language.en')],
            ]}
            onChange={(next) => {
              setForm((current) => ({ ...current, locale: next === 'en' ? 'en' : 'ar' }));
            }}
          />
          <div className="flex items-end pb-2">
            <Checkbox
              checked={form.marketingConsent}
              onCheckedChange={(checked) => {
                setForm((current) => ({ ...current, marketingConsent: checked === true }));
              }}
              label={t('customerDialog.marketing')}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog to add or change one of a customer's addresses; the country decides whether a
 * governorate is chosen.
 *
 * @param props - The customer, the address to change (none to add one), and the save.
 * @param props.customer - The customer, for the new address's name and phone.
 * @param props.address - The address, or `null` to add one.
 * @returns The dialog.
 */
export function AddressDialog({
  customer,
  address,
  pending,
  refusedField,
  onClose,
  onSubmit,
}: CustomerDialogBase<CustomerAddressWrite> & {
  readonly customer: CustomerRecord;
  readonly address: CustomerAddressRecord | null;
}): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  const current = address?.address;
  // Under the contact limit the masked phone is never copied, nor an address's phone changed.
  const phoneLocked = customer.contactHidden && current !== undefined;
  const [form, setForm] = useState({
    label: address?.label ?? '',
    firstName: current?.firstName ?? customer.firstName,
    lastName: current?.lastName ?? customer.lastName,
    company: current?.company ?? '',
    address1: current?.address1 ?? '',
    address2: current?.address2 ?? '',
    city: current?.city ?? '',
    region: current?.region ?? '',
    postalCode: current?.postalCode ?? '',
    country: current?.country ?? 'JO',
    phone: current?.phone ?? (customer.contactHidden ? '' : (customer.phone ?? '')),
    isDefault: address?.isDefault ?? customer.addresses.length === 0,
  });
  const handleChange =
    (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
      setForm((now) => ({ ...now, [field]: event.target.value }));
    };
  const regions = listCountryRegions(form.country);
  const required = ['firstName', 'lastName', 'address1', 'city'] as const;
  const missing =
    required.some((field) => form[field].trim() === '') ||
    (regions.length > 0 && form.region === '');
  const readFieldError = (field: string) =>
    refusedField === field ? t('customerDialog.error.required') : undefined;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={address ? t('addressDialog.editTitle') : t('addressDialog.addTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={pending || missing}
              onClick={() => {
                onSubmit({
                  label: form.label,
                  isDefault: form.isDefault,
                  address: {
                    firstName: form.firstName,
                    lastName: form.lastName,
                    company: form.company,
                    address1: form.address1,
                    address2: form.address2,
                    city: form.city,
                    region: regions.length > 0 ? form.region : null,
                    postalCode: form.postalCode,
                    country: form.country,
                    phone: form.phone,
                  },
                });
              }}
            >
              {t('addressDialog.save')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <ChoiceField
            label={t('addressDialog.country')}
            value={form.country}
            options={MARKET_COUNTRY_CODES.map((code) => [code, formatRegionName(locale, code)])}
            onChange={(next) => {
              setForm((now) => ({ ...now, country: next, region: '' }));
            }}
          />
          <FormField label={t('addressDialog.label')}>
            <Input
              value={form.label}
              maxLength={40}
              placeholder={t('addressDialog.labelPlaceholder')}
              onChange={handleChange('label')}
            />
          </FormField>
          <FormField label={t('customerDialog.firstName')} error={readFieldError('firstName')}>
            <Input value={form.firstName} onChange={handleChange('firstName')} />
          </FormField>
          <FormField label={t('customerDialog.lastName')} error={readFieldError('lastName')}>
            <Input value={form.lastName} onChange={handleChange('lastName')} />
          </FormField>
          {regions.length > 0 && (
            <ChoiceField
              label={t('addressDialog.region')}
              value={form.region}
              options={regions.map((region) => [
                region.code,
                readRegionName(region.code, locale) ?? region.code,
              ])}
              onChange={(next) => {
                setForm((now) => ({ ...now, region: next }));
              }}
            />
          )}
          <FormField label={t('addressDialog.city')} error={readFieldError('city')}>
            <Input value={form.city} onChange={handleChange('city')} />
          </FormField>
          <FormField label={t('addressDialog.address1')} error={readFieldError('address1')}>
            <Input value={form.address1} onChange={handleChange('address1')} />
          </FormField>
          <FormField label={t('addressDialog.address2')}>
            <Input value={form.address2} onChange={handleChange('address2')} />
          </FormField>
          <FormField label={t('addressDialog.postalCode')}>
            <Input value={form.postalCode} onChange={handleChange('postalCode')} />
          </FormField>
          <FormField
            label={t('addressDialog.phone')}
            error={refusedField === 'phone' ? t('customerDialog.error.phone') : undefined}
            {...(phoneLocked ? { helper: t('customerDialog.contactHidden') } : {})}
          >
            <Input
              dir="ltr"
              type="tel"
              value={form.phone}
              disabled={phoneLocked}
              onChange={handleChange('phone')}
            />
          </FormField>
          <FormField label={t('addressDialog.company')}>
            <Input value={form.company} onChange={handleChange('company')} />
          </FormField>
          <div className="flex items-end pb-2">
            <Checkbox
              checked={form.isDefault}
              onCheckedChange={(checked) => {
                setForm((now) => ({ ...now, isDefault: checked === true }));
              }}
              label={t('addressDialog.default')}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A change of a customer: what runs, and the toast it ends with. */
export interface CustomerChange {
  readonly run: () => Promise<CustomerRecord>;
  readonly done: string;
}

/**
 * Saves a change of a customer from a dialog or the page (20, 21): the answer replaces the
 * customer in the cache, the list is read again, and a toast tells it; a refusal naming a
 * field keeps the dialog open with the field marked.
 *
 * @param storeId - The store.
 * @param onSaved - Runs with the customer once saved (closes the dialog, opens the page).
 * @returns The mutation, and the field a refusal named.
 */
export function useCustomerMutation(
  storeId: string,
  onSaved: (customer: CustomerRecord) => void,
): {
  readonly mutation: UseMutationResult<CustomerRecord, Error, CustomerChange>;
  readonly refusedField: string | null;
  readonly clearRefusal: () => void;
} {
  const { t } = useI18n<CustomersCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [refusedField, setRefusedField] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (work: CustomerChange) => {
      const customer = await work.run();
      showToast({ variant: 'success', title: work.done });
      return customer;
    },
    onSuccess: async (customer) => {
      setRefusedField(null);
      queryClient.setQueryData(buildCustomerQueryKey(storeId, customer.id), customer);
      onSaved(customer);
      await queryClient.invalidateQueries({ queryKey: buildCustomerListQueryKey(storeId) });
    },
    onError: (error) => {
      if (error instanceof GraphqlRequestError && error.code === 'VALIDATION') {
        setRefusedField(error.field ?? null);
        return;
      }
      showToast({ variant: 'error', title: t('customer.toast.failed') });
    },
  });
  return {
    mutation,
    refusedField,
    clearRefusal: () => {
      setRefusedField(null);
    },
  };
}
