/**
 * Screen 42's shipping-app cards (P5-08): the boxes the store ships in (live rates and labels
 * are priced with the default one), and "Carriers & labels": each shipping app of the App
 * Store, connected, installed waiting for its keys, or to install.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  EmptyState,
  FormField,
  Icon,
  IconButton,
  Input,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { AppIcon } from './app-parts.tsx';
import { buildStoreAppsQueryKey, requestStoreApps } from './apps-api.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import type { SalesCatalog } from './messages.ts';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';
import {
  buildShippingPackagesQueryKey,
  buildStoreCarriersQueryKey,
  requestShippingPackages,
  requestStoreCarriers,
  submitShippingPackage,
  submitShippingPackageDeletion,
  type ShippingPackageRecord,
} from './shipping-api.ts';

/** A box as the dialog types it. */
interface PackageForm {
  readonly name: string;
  readonly lengthCm: string;
  readonly widthCm: string;
  readonly heightCm: string;
  readonly weightGrams: string;
  readonly isDefault: boolean;
}

/** The dialog's numeric fields, with their bounds. */
const PACKAGE_NUMBERS = [
  ['lengthCm', 1, 300],
  ['widthCm', 1, 300],
  ['heightCm', 1, 300],
  ['weightGrams', 0, 70_000],
] as const;

/**
 * Describes a box's size and own weight ("35 × 45 × 2 cm · 0.05 kg").
 *
 * @param t - The messages.
 * @param box - The box.
 * @returns The text.
 */
export function describePackageSize(
  t: ReturnType<typeof useI18n<SalesCatalog>>['t'],
  box: Pick<ShippingPackageRecord, 'lengthCm' | 'widthCm' | 'heightCm' | 'weightGrams'>,
): string {
  return t('sales.shipping.packages.size', {
    length: box.lengthCm,
    width: box.widthCm,
    height: box.heightCm,
    weight: box.weightGrams / 1000,
  });
}

/**
 * The package sizes card: each box with its size, the default marked; add, edit and delete
 * with settings: edit.
 *
 * @param props - The store and whether the member may change it.
 * @param props.storeId - The store.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
export function ShippingPackagesCard({
  storeId,
  canEdit,
}: {
  readonly storeId: string;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const key = buildShippingPackagesQueryKey(storeId);
  const packages = useQuery({ queryKey: key, queryFn: () => requestShippingPackages(storeId) });
  const [editing, setEditing] = useState<ShippingPackageRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ShippingPackageRecord | null>(null);
  const remove = useMutation({
    mutationFn: (box: ShippingPackageRecord) => submitShippingPackageDeletion(storeId, box.id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: key });
      showToast({ variant: 'success', title: t('sales.shipping.packages.deleted') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });
  return (
    <Card>
      <CardHeader
        title={t('sales.shipping.packages.title')}
        description={t('sales.shipping.packages.description')}
      >
        {canEdit && (
          <Button
            variant="outline"
            icon="plus"
            className="self-start"
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('sales.shipping.packages.add')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {packages.data?.length === 0 && (
          <EmptyState icon="box" title={t('sales.shipping.packages.empty')} />
        )}
        {packages.data?.map((box) => (
          <div
            key={box.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
          >
            <span className="flex min-w-0 items-center gap-3">
              <Icon name="box" size={16} className="shrink-0" />
              <span className="grid">
                <span className="text-body-semibold">{box.name}</span>
                <span className="text-body-small text-muted-foreground" dir="ltr">
                  {describePackageSize(t, box)}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {box.isDefault && (
                <Badge variant="secondary">{t('sales.shipping.packages.default')}</Badge>
              )}
              {canEdit && (
                <>
                  <IconButton
                    icon="pencil"
                    variant="ghost"
                    label={t('sales.shipping.packages.edit', { name: box.name })}
                    onClick={() => {
                      setEditing(box);
                    }}
                  />
                  <IconButton
                    icon="trash"
                    variant="ghost"
                    label={t('sales.shipping.packages.delete', { name: box.name })}
                    onClick={() => {
                      setDeleting(box);
                    }}
                  />
                </>
              )}
            </span>
          </div>
        ))}
      </CardContent>
      {editing && (
        <ShippingPackageDialog
          storeId={storeId}
          box={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('sales.shipping.packages.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('sales.shipping.packages.deleteBody')}
        confirmLabel={t('sales.shipping.packages.deleteConfirm')}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </Card>
  );
}

/**
 * The box dialog: its name, three sides in centimetres, its own weight in grams, and whether
 * it is the default.
 *
 * @param props - The store, the box (or none for a new one) and how to close.
 * @param props.storeId - The store.
 * @param props.box - The box, or `null` for a new one.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function ShippingPackageDialog({
  storeId,
  box,
  onClose,
}: {
  readonly storeId: string;
  readonly box: ShippingPackageRecord | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [form, setForm] = useState<PackageForm>({
    name: box?.name ?? '',
    lengthCm: box ? String(box.lengthCm) : '',
    widthCm: box ? String(box.widthCm) : '',
    heightCm: box ? String(box.heightCm) : '',
    weightGrams: box ? String(box.weightGrams) : '0',
    isDefault: box?.isDefault ?? false,
  });
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const save = useMutation({
    mutationFn: (input: Parameters<typeof submitShippingPackage>[2]) =>
      submitShippingPackage(storeId, box?.id ?? null, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildShippingPackagesQueryKey(storeId) });
      showToast({ variant: 'success', title: t('sales.shipping.packages.saved') });
      onClose();
    },
    onError: (error) => {
      if (error instanceof GraphqlRequestError && error.field) setInvalid(new Set([error.field]));
      showToast({
        variant: 'error',
        title: t(
          error instanceof GraphqlRequestError && error.code === 'LIMIT_REACHED'
            ? 'sales.shipping.packages.limit'
            : 'sales.error.save',
        ),
      });
    },
  });
  const submit = () => {
    const refused = new Set<string>();
    if (form.name.trim() === '') refused.add('name');
    const numbers = Object.fromEntries(
      PACKAGE_NUMBERS.map(([field, min, max]) => {
        const value = Number(form[field]);
        if (form[field].trim() === '' || !Number.isInteger(value) || value < min || value > max) {
          refused.add(field);
        }
        return [field, value];
      }),
    ) as Record<(typeof PACKAGE_NUMBERS)[number][0], number>;
    setInvalid(refused);
    if (refused.size > 0) return;
    save.mutate({ name: form.name.trim(), ...numbers, isDefault: form.isDefault });
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t(box ? 'sales.shipping.packages.editTitle' : 'sales.shipping.packages.addTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button disabled={save.isPending} onClick={submit}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField
            label={t('sales.shipping.packages.name')}
            error={invalid.has('name') ? t('sales.shipping.packages.invalid') : undefined}
            className="sm:col-span-2"
          >
            <Input
              value={form.name}
              maxLength={60}
              onChange={(event) => {
                setForm({ ...form, name: event.target.value });
              }}
            />
          </FormField>
          {PACKAGE_NUMBERS.map(([field, min, max]) => (
            <FormField
              key={field}
              label={t(`sales.shipping.packages.${field}`)}
              error={invalid.has(field) ? t('sales.shipping.packages.invalid') : undefined}
            >
              <Input
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                value={form[field]}
                onChange={(event) => {
                  setForm({ ...form, [field]: event.target.value });
                }}
              />
            </FormField>
          ))}
          <Checkbox
            className="sm:col-span-2"
            label={t('sales.shipping.packages.makeDefault')}
            checked={form.isDefault}
            onCheckedChange={(checked) => {
              setForm({ ...form, isDefault: checked === true });
            }}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Carriers & labels": the App Store's shipping apps with where each stands for the store:
 * connected (its mode), installed waiting for its keys, or not installed.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The card.
 */
export function ShippingCarriersCard({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const apps = useQuery({
    queryKey: buildStoreAppsQueryKey(storeId),
    queryFn: () => requestStoreApps(storeId),
  });
  const carriers = useQuery({
    queryKey: buildStoreCarriersQueryKey(storeId),
    queryFn: () => requestStoreCarriers(storeId),
  });
  const shippingApps = (apps.data ?? []).filter((entry) => entry.listing.category === 'shipping');
  return (
    <Card>
      <CardHeader
        title={t('sales.shipping.carriers.title')}
        description={t('sales.shipping.carriers.description')}
      />
      <CardContent className="flex flex-col gap-2">
        {shippingApps.map(({ listing, installation }) => {
          const carrier = carriers.data?.find((row) => row.appId === listing.id);
          return (
            <div
              key={listing.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <span className="flex min-w-0 items-center gap-3">
                <AppIcon name={listing.name} />
                <span className="grid">
                  <span className="text-body-semibold">{listing.name}</span>
                  <span className="text-body-small text-muted-foreground">
                    {carrier
                      ? t(`sales.shipping.carriers.mode.${carrier.mode}`)
                      : t('sales.shipping.carriers.app')}
                  </span>
                </span>
              </span>
              {carrier ? (
                <Badge variant={carrier.status === 'connected' ? 'success' : 'destructive'}>
                  {t(
                    carrier.status === 'connected'
                      ? 'sales.shipping.carriers.connected'
                      : 'sales.shipping.carriers.error',
                  )}
                </Badge>
              ) : (
                <Button asChild variant="outline">
                  <Link to="/s/$storeId/apps/$appId" params={{ storeId, appId: listing.id }}>
                    {t(
                      installation
                        ? 'sales.shipping.carriers.connect'
                        : 'sales.shipping.carriers.install',
                    )}
                  </Link>
                </Button>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
